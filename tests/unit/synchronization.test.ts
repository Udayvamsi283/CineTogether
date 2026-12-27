import { describe, expect, it } from 'vitest';
import type { PlaybackState } from '@cinetogether/shared';
import { playbackDiagnostics } from '@/lib/diagnostics/playbackDiagnostics';
import { ClockSyncEngine } from '@/lib/synchronization/clockSync';
import {
  computeExpectedPlaybackPosition,
  evaluateDriftCorrection,
} from '@/lib/synchronization/driftEngine';
import {
  BUBBLE_CONSTRAINTS,
  clampBubbleSize,
  getBubblePixelCoords,
  getMaxBubbleSize,
  pixelCoordsToBubblePosition,
} from '@/lib/playback/bubbleConstraints';
import { computeQuickFileFingerprint } from '@/lib/media/fileVerification';
import { convertSrtToWebVtt } from '@/lib/media/subtitles';

describe('Synchronization Position & Drift Engine (V1.1)', () => {
  const baseState: PlaybackState = {
    mediaId: 'movie-1',
    mediaGeneration: 1,
    isPlaying: true,
    position: 120,
    playbackRate: 1,
    updatedAt: 1_000_000,
    revision: 2,
  };

  it('returns static position when paused regardless of elapsed time', () => {
    const paused: PlaybackState = { ...baseState, isPlaying: false, position: 42.5 };
    expect(computeExpectedPlaybackPosition(paused, 1_060_000, 300)).toBe(42.5);
  });

  it('computes expected position using seconds and server ms timestamps cleanly', () => {
    expect(computeExpectedPlaybackPosition(baseState, 1_005_500, 600)).toBeCloseTo(125.5, 4);
    expect(
      computeExpectedPlaybackPosition({ ...baseState, playbackRate: 1.5 }, 1_004_000, 600),
    ).toBeCloseTo(126, 4);
  });

  it('clamps expected position to [0, duration] and handles future scheduled start', () => {
    expect(computeExpectedPlaybackPosition(baseState, 999_500, 600)).toBe(120);
    expect(computeExpectedPlaybackPosition(baseState, 2_000_000, 180)).toBe(180);
  });

  it('takes no action when drift is within ±250ms deadband', () => {
    const decision = evaluateDriftCorrection({
      currentTimeSec: 120.2,
      expectedTimeSec: 120,
      authoritativeRate: 1,
      isPlaying: true,
      currentlySoftCorrecting: false,
      nowPerfMs: 20_000,
      lastHardSeekPerfMs: 0,
      lastSeekOrStartPerfMs: 0,
    });
    expect(decision.action).toBe('none');
    expect(decision.targetRate).toBe(1);
    expect(decision.nextSoftCorrecting).toBe(false);
  });

  it('applies bounded ±3% soft rate correction between 250ms and 1500ms drift', () => {
    const behind = evaluateDriftCorrection({
      currentTimeSec: 119.3,
      expectedTimeSec: 120,
      authoritativeRate: 1,
      isPlaying: true,
      currentlySoftCorrecting: false,
      nowPerfMs: 20_000,
      lastHardSeekPerfMs: 0,
      lastSeekOrStartPerfMs: 0,
    });
    expect(behind.action).toBe('soft_rate');
    expect(behind.targetRate).toBeGreaterThan(1);
    expect(behind.targetRate).toBeLessThanOrEqual(1.03);
    expect(behind.nextSoftCorrecting).toBe(true);

    const ahead = evaluateDriftCorrection({
      currentTimeSec: 120.9,
      expectedTimeSec: 120,
      authoritativeRate: 1,
      isPlaying: true,
      currentlySoftCorrecting: false,
      nowPerfMs: 20_000,
      lastHardSeekPerfMs: 0,
      lastSeekOrStartPerfMs: 0,
    });
    expect(ahead.action).toBe('soft_rate');
    expect(ahead.targetRate).toBeLessThan(1);
    expect(ahead.targetRate).toBeGreaterThanOrEqual(0.97);
  });

  it('honors 140ms hysteresis when exiting soft correction', () => {
    // 180ms drift is inside 250ms deadband, but > 140ms hysteresis exit threshold
    const stillCorrecting = evaluateDriftCorrection({
      currentTimeSec: 120.18,
      expectedTimeSec: 120,
      authoritativeRate: 1,
      isPlaying: true,
      currentlySoftCorrecting: true,
      nowPerfMs: 20_000,
      lastHardSeekPerfMs: 0,
      lastSeekOrStartPerfMs: 0,
    });
    expect(stillCorrecting.action).toBe('soft_rate');

    // 90ms drift exits soft correction
    const settled = evaluateDriftCorrection({
      currentTimeSec: 120.09,
      expectedTimeSec: 120,
      authoritativeRate: 1,
      isPlaying: true,
      currentlySoftCorrecting: true,
      nowPerfMs: 20_000,
      lastHardSeekPerfMs: 0,
      lastSeekOrStartPerfMs: 0,
    });
    expect(settled.action).toBe('none');
    expect(settled.nextSoftCorrecting).toBe(false);
  });

  it('requires 3 consecutive >1500ms samples before hard seeking and respects 10s cooldown', () => {
    // Sample 1: > 1500ms -> soft_rate while building persistence streak
    const s1 = evaluateDriftCorrection({
      currentTimeSec: 117.5,
      expectedTimeSec: 120,
      authoritativeRate: 1,
      isPlaying: true,
      currentlySoftCorrecting: false,
      consecutiveHardDriftSamples: 0,
      nowPerfMs: 20_000,
      lastHardSeekPerfMs: 0,
      lastSeekOrStartPerfMs: 0,
    });
    expect(s1.action).toBe('soft_rate');
    expect(s1.nextHardDriftStreak).toBe(1);

    // Sample 2: streak = 2
    const s2 = evaluateDriftCorrection({
      currentTimeSec: 117.5,
      expectedTimeSec: 120,
      authoritativeRate: 1,
      isPlaying: true,
      currentlySoftCorrecting: true,
      consecutiveHardDriftSamples: s1.nextHardDriftStreak,
      nowPerfMs: 22_000,
      lastHardSeekPerfMs: 0,
      lastSeekOrStartPerfMs: 0,
    });
    expect(s2.action).toBe('soft_rate');
    expect(s2.nextHardDriftStreak).toBe(2);

    // Sample 3: streak = 3 -> hard_seek!
    const s3 = evaluateDriftCorrection({
      currentTimeSec: 117.5,
      expectedTimeSec: 120,
      authoritativeRate: 1,
      isPlaying: true,
      currentlySoftCorrecting: true,
      consecutiveHardDriftSamples: s2.nextHardDriftStreak,
      nowPerfMs: 24_000,
      lastHardSeekPerfMs: 0,
      lastSeekOrStartPerfMs: 0,
    });
    expect(s3.action).toBe('hard_seek');
    expect(s3.seekToSec).toBe(120);

    // Within 10s cooldown -> falls back to soft_rate
    const cooldown = evaluateDriftCorrection({
      currentTimeSec: 117.5,
      expectedTimeSec: 120,
      authoritativeRate: 1,
      isPlaying: true,
      currentlySoftCorrecting: false,
      consecutiveHardDriftSamples: 3,
      nowPerfMs: 28_000,
      lastHardSeekPerfMs: 24_000,
      lastSeekOrStartPerfMs: 24_000,
    });
    expect(cooldown.action).not.toBe('hard_seek');
  });

  it('suspends correction during seeking, stabilization window, or readyState < 2', () => {
    const seeking = evaluateDriftCorrection({
      currentTimeSec: 115,
      expectedTimeSec: 120,
      authoritativeRate: 1,
      isPlaying: true,
      isVideoSeeking: true,
      readyState: 4,
      currentlySoftCorrecting: false,
      consecutiveHardDriftSamples: 3,
      nowPerfMs: 20_000,
      lastHardSeekPerfMs: 0,
      lastSeekOrStartPerfMs: 0,
    });
    expect(seeking.action).toBe('none');
    expect(seeking.reason).toBe('suspended_while_seeking');

    const stabilizing = evaluateDriftCorrection({
      currentTimeSec: 115,
      expectedTimeSec: 120,
      authoritativeRate: 1,
      isPlaying: true,
      isVideoSeeking: false,
      readyState: 4,
      currentlySoftCorrecting: false,
      consecutiveHardDriftSamples: 3,
      nowPerfMs: 21_000,
      lastHardSeekPerfMs: 0,
      lastSeekOrStartPerfMs: 19_500, // within 2500ms stabilization
    });
    expect(stabilizing.action).toBe('none');
    expect(stabilizing.reason).toBe('suspended_post_seek_stabilization');

    const notReady = evaluateDriftCorrection({
      currentTimeSec: 115,
      expectedTimeSec: 120,
      authoritativeRate: 1,
      isPlaying: true,
      isVideoSeeking: false,
      readyState: 1,
      currentlySoftCorrecting: false,
      consecutiveHardDriftSamples: 3,
      nowPerfMs: 20_000,
      lastHardSeekPerfMs: 0,
      lastSeekOrStartPerfMs: 0,
    });
    expect(notReady.action).toBe('none');
    expect(notReady.reason).toBe('suspended_insufficient_ready_state');
  });
});

describe('ClockSyncEngine', () => {
  it('filters RTT outliers, handles positive/negative offsets, and maps monotonic time', () => {
    const engine = new ClockSyncEngine(10);
    engine.recordSample({
      clientSendPerfMs: 100,
      clientReceivePerfMs: 120,
      serverReceiveMs: 5108,
      serverSendMs: 5112,
      clientReceiveEpochMs: 120,
    });
    engine.recordSample({
      clientSendPerfMs: 200,
      clientReceivePerfMs: 216,
      serverReceiveMs: 5207,
      serverSendMs: 5209,
      clientReceiveEpochMs: 216,
    });
    // High-RTT outlier spike with skewed server time
    const stats = engine.recordSample({
      clientSendPerfMs: 300,
      clientReceivePerfMs: 1300,
      serverReceiveMs: 9000,
      serverSendMs: 9005,
      clientReceiveEpochMs: 1300,
    });

    expect(stats.isSynchronized).toBe(true);
    expect(stats.rttMs).toBe(14);
    const est = engine.estimateServerNow(1000);
    expect(est).toBeGreaterThan(5950);
    expect(est).toBeLessThan(6050);
  });

  it('smoothly recalibrates mild jitter without sudden discontinuities', () => {
    const engine = new ClockSyncEngine(10);
    for (let i = 0; i < 4; i += 1) {
      engine.recordSample({
        clientSendPerfMs: 1000 + i * 100,
        clientReceivePerfMs: 1020 + i * 100,
        serverReceiveMs: 1010 + i * 100 + 2000,
        serverSendMs: 1010 + i * 100 + 2000,
      });
    }
    const before = engine.estimateServerNow(2000);
    // Single 150ms asymmetric delay sample -> smoothed rather than full jump
    engine.recordSample({
      clientSendPerfMs: 1500,
      clientReceivePerfMs: 1515,
      serverReceiveMs: 1507 + 2150,
      serverSendMs: 1508 + 2150,
    });
    const after = engine.estimateServerNow(2000);
    expect(Math.abs(after - before)).toBeLessThan(100);
  });
});

describe('PlaybackDiagnosticsLogger', () => {
  it('stores bounded entries and exports sanitized JSON report', () => {
    playbackDiagnostics.clear();
    for (let i = 0; i < 420; i += 1) {
      playbackDiagnostics.record({
        event: 'playing',
        revision: i,
        mediaGeneration: 1,
        reason: `Tick ${i}`,
      });
    }
    expect(playbackDiagnostics.getEntries().length).toBe(400);

    const json = playbackDiagnostics.buildExportReport({
      roomId: 'room-1',
      viewingMode: 'synchronized_local',
      mediaGeneration: 1,
      nativePlaybackTest: false,
      pauseTogetherOnBuffering: false,
      clockSync: {
        offsetMs: 12,
        rttMs: 25,
        jitterMs: 3,
        sampleCount: 5,
        isSynchronized: true,
      },
      communicationStats: null,
      mediaStats: null,
      fileMetadata: null,
    });
    const parsed = JSON.parse(json) as { timeline: unknown[]; roomSummary: { roomId: string } };
    expect(parsed.roomSummary.roomId).toBe('room-1');
    expect(parsed.timeline).toHaveLength(400);
    playbackDiagnostics.clear();
  });
});

describe('Webcam Bubble Constraints', () => {
  it('clamps bubble size and keeps coordinates inside container bounds', () => {
    const container = { width: 1280, height: 720 };
    expect(clampBubbleSize(40, container)).toBe(BUBBLE_CONSTRAINTS.MIN_SIZE);
    expect(clampBubbleSize(500, container)).toBe(500);
    expect(clampBubbleSize(4000, container)).toBe(getMaxBubbleSize(container));

    const pos = pixelCoordsToBubblePosition(-200, 9999, 130, container);
    const px = getBubblePixelCoords(pos, container);
    expect(px.x).toBeGreaterThanOrEqual(BUBBLE_CONSTRAINTS.EDGE_PADDING);
    expect(px.y + px.size).toBeLessThanOrEqual(
      container.height - BUBBLE_CONSTRAINTS.BOTTOM_CONTROLS_RESERVE + 1,
    );
  });
});

describe('File Quick Fingerprint & Subtitles', () => {
  it('produces deterministic fingerprints sensitive to size and content', async () => {
    const makeFakeFile = (content: string, reportedSize?: number) => {
      const bytes = new TextEncoder().encode(content);
      return {
        size: reportedSize ?? bytes.byteLength,
        slice(start?: number, end?: number) {
          const sliced = bytes.slice(start, end);
          return new Blob([sliced]);
        },
      };
    };

    const h1 = await computeQuickFileFingerprint(makeFakeFile('cine-together-movie-bytes'), 8);
    const h2 = await computeQuickFileFingerprint(makeFakeFile('cine-together-movie-bytes'), 8);
    const h3 = await computeQuickFileFingerprint(makeFakeFile('cine-together-movie-bytes', 999), 8);

    expect(h1).toBe(h2);
    expect(h1).toHaveLength(64);
    expect(h1).not.toBe(h3);
  });

  it('converts SRT subtitles to sanitized WebVTT', () => {
    const srt = `1
00:00:01,500 --> 00:00:04,000
Hello <script>alert(1)</script><i>world</i>!`;
    const vtt = convertSrtToWebVtt(srt);
    expect(vtt.startsWith('WEBVTT')).toBe(true);
    expect(vtt).toContain('00:00:01.500 --> 00:00:04.000');
    expect(vtt).toContain('Hello <i>world</i>!');
    expect(vtt).not.toContain('<script>');
  });
});
