# Synchronization Algorithm

## Design Goals

- Maintain tight playback alignment (target < 100–150 ms drift during stable foreground playback under favorable network conditions) without requiring synchronized OS wall clocks.
- Avoid transmitting movie bytes or constantly seeking during normal playback.
- Prevent feedback loops, oscillation, and stale commands after movie replacement or mode switches.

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

- Every accepted command increments `revision`.
- Every movie replacement or viewing mode transition increments `mediaGeneration`; stale commands referencing an older `mediaGeneration` are rejected.
- Commands carry a client-generated `commandId` for idempotency.

## 2. NTP-Inspired Clock Synchronization

`ClockSyncEngine` sends bursts of `playback:sync-request` pings (5 samples on connect/resync, 2 samples every 15 seconds):

- Records `clientSendPerfMs` (`performance.now()`), `serverReceiveTime`, `serverSendTime`, and `clientReceivePerfMs`.
- Computes round-trip time subtracting server processing delta:
  `rtt = (t4 - t1) - (t3 - t2)`.
- Filters out high-RTT outliers (`rtt > max(minRtt * 2.5, medianRtt * 1.8, 30)`).
- Weights the lowest-RTT samples by `1 / max(1, rtt)` to anchor monotonic `performance.now()` to estimated server Unix epoch milliseconds.

## 3. Scheduled Playback Start

When the host clicks **Start Movie** (or seeks while playing):
1. The server computes an adaptive lead window (`clamp(rtt * 1.5 + 240, 350, 1800)` ms).
2. `updatedAt` is set to `executeAtServerMs = now + leadMs`.
3. Both clients receive `playback:scheduled-action`, pre-seek to `targetPosition`, and schedule `video.play()` at `serverTimeToLocalPerfNow(executeAtServerMs)`.

## 4. Adaptive Drift Correction

Every ~750 ms (and immediately on `visibilitychange` when returning to foreground), the client evaluates `driftMs = (video.currentTime - expectedTimeSec) * 1000`:

| Absolute Drift | Action | Details |
|---|---|---|
| `<= 100 ms` (or `<= 45 ms` when exiting soft correction) | **None** | Restores `authoritativeRate` cleanly (hysteresis prevents oscillation). |
| `100 ms – 500 ms` | **Soft Rate Correction** | Temporarily scales `playbackRate` within ±5% of `authoritativeRate` (speeds up if behind, slows down if ahead). |
| `> 500 ms` | **Hard Seek** | Seeks directly to `expectedTimeSec`, guarded by a 2.2s seek cooldown (falls back to ±5% rate correction during cooldown). |

## 5. Two-Stage File Verification

1. **Stage 1 (Quick Fingerprint)**: Computes SHA-256 over the 8-byte file size + 1 MiB slices from the start, middle, and end of the `File`. Completes in milliseconds regardless of file size and allows immediate playback readiness (`Quick Match`).
2. **Stage 2 (Full Worker SHA-256)**: Streams 4 MiB chunks in a dedicated Web Worker using `@noble/hashes/sha2.js` (`sha256.create()`). Never allocates an `ArrayBuffer` for the entire movie, supports cancellation/restart, and upgrades matched files to `Fully Verified`.

## 6. Pause Together on Buffering

When enabled (default in Synced Local mode), `waiting`/`stalled` events debounced by 650 ms notify the server, which pauses the room at the projected position until all buffering participants recover, then triggers a scheduled coordinated resume.
