# Synchronization Algorithm (V1.1)

## Design Goals

- Prioritize uninterrupted, smooth local movie decoding over chasing sub-frame drift.
- Maintain comfortable playback alignment (generally within 250–500 ms during stable foreground playback under favorable network conditions) without requiring synchronized OS wall clocks.
- Avoid transmitting movie bytes, triggering buffering feedback loops, or re-executing commands on periodic snapshots.

## 1. Authoritative Server Playback State

The server maintains the single authoritative `PlaybackState` per room:

```typescript
interface PlaybackState {
  mediaId: string;
  mediaGeneration: number;
  isPlaying: boolean;
  position: number;      // seconds at updatedAt
  playbackRate: number;  // e.g. 1.0
  updatedAt: number;     // Server Unix epoch milliseconds
  revision: number;      // Monotonically incremented per mutation
}
```

- Every accepted explicit command increments `revision`.
- Periodic canonical snapshots (~2.5s) carry the same `revision`; clients use them only to evaluate drift on the 2000ms timer and **never** re-trigger `play()`, `pause()`, or `currentTime` assignment on duplicate revisions.
- Scheduled actions (`playback:scheduled-action`) are consumed once by `actionId` and cleared immediately so subsequent snapshots or state updates never re-seek or restart playback.

## 2. NTP-Inspired Clock Synchronization

`ClockSyncEngine` sends bursts of `playback:sync-request` pings (5 samples on connect/resync, 2 samples every 15 seconds):

- Records `clientSendPerfMs` (`performance.now()`), `serverReceiveTime`, `serverSendTime`, and `clientReceivePerfMs`.
- Computes round-trip time subtracting server processing delta:
  `rtt = (t4 - t1) - (t3 - t2)`.
- Filters out high-RTT outliers (`rtt > max(minRtt * 2.5, medianRtt * 1.8, 30)`).
- Weights the lowest-RTT samples by `1 / max(1, rtt)` and smooths mild recalibration deltas (`<= 400 ms` via exponential blend) to prevent sudden clock jumps mid-movie.

## 3. Adaptive Drift Correction Defaults (V1.1)

| Setting | Default Value | Purpose |
|---|---|---|
| Drift deadband | `250 ms` | No correction applied during normal playback |
| Soft correction range | `250–1500 ms` | Gentle rate nudge without interrupting decoding |
| Maximum speed correction | `±3%` | Imperceptible pitch/tempo adjustment |
| Hysteresis exit threshold | `140 ms` | Prevents oscillation around deadband boundary |
| Drift evaluation interval | `2000 ms` | Low overhead; avoids aggressive micro-corrections |
| Hard correction threshold | `1500 ms` | Only for large persistent desynchronization |
| Hard correction persistence | `3 consecutive samples` | Ignores transient keyframe/scheduler jitter |
| Automatic hard-seek cooldown | `10000 ms` | Prevents seek/buffer loops |
| Post-seek stabilization period | `2500 ms` | Suspends drift & buffering reports after seeks/starts |
| Pause Together on Buffering | `Disabled` by default | Opt-in; requires 2.5s sustained starvation without progress |

Drift evaluation is automatically suspended while `video.seeking === true` or `video.readyState < 2`. Explicit user/remote seek commands remain immediately responsive and bypass automatic correction cooldowns.

## 4. Two-Stage File Verification

1. **Stage 1 (Quick Fingerprint)**: Hashes file size + 1 MiB slices from start, middle, and end (`Quick Match`). Completes in milliseconds.
2. **Stage 2 (Full Worker SHA-256)**: Streams 4 MiB chunks in a Web Worker using `@noble/hashes/sha2.js`, **automatically paused during active movie playback** (preserving incremental hash state) and resumed when paused, plus cached in-session per file identity.
