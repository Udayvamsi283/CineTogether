import { describe, expect, it } from 'vitest';
import type { PlaybackState } from '@cinetogether/shared';
import { ClockSyncEngine } from '@/lib/synchronization/clockSync';
import {
  computeExpectedPlaybackPosition,
  evaluateDriftCorrection,
} from '@/lib/synchronization/driftEngine';
import {
  BUBBLE_CONSTRAINTS,
  clampBubbleSize,
  getBubblePixelCoords,
  pixelCoordsToBubblePosition,
} from '@/lib/playback/bubbleConstraints';
import { computeQuickFileFingerprint } from '@/lib/media/fileVerification';
import { convertSrtToWebVtt } from '@/lib/media/subtitles';

describe('Synchronization Position & Drift Engine', () => {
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
    // 5.5 seconds after updatedAt at 1.0x rate
    expect(computeExpectedPlaybackPosition(baseState, 1_005_500, 600)).toBeCloseTo(125.5, 4);
    // At 1.5x rate, 4 seconds elapsed => +6 seconds
    expect(
      computeExpectedPlaybackPosition({ ...baseState, playbackRate: 1.5 }, 1_004_000, 600),
    ).toBeCloseTo(126, 4);
  });

  it('clamps expected position to [0, duration] and handles future scheduled start', () => {
    // Before scheduled start timestamp -> elapsed clamped to 0
    expect(computeExpectedPlaybackPosition(baseState, 999_500, 600)).toBe(120);
    // Beyond duration -> clamped to duration
    expect(computeExpectedPlaybackPosition(baseState, 2_000_000, 180)).toBe(180);
  });

  it('takes no action when drift is within ±100ms deadband', () => {
    const decision = evaluateDriftCorrection({
      currentTimeSec: 120.06,
      expectedTimeSec: 120,
      authoritativeRate: 1,
      isPlaying: true,
      currentlySoftCorrecting: false,
      nowPerfMs: 5000,
      lastHardSeekPerfMs: 0,
    });
    expect(decision.action).toBe('none');
    expect(decision.targetRate).toBe(1);
    expect(decision.nextSoftCorrecting).toBe(false);
  });

  it('applies bounded ±5% soft rate correction between 100ms and 500ms drift', () => {
    // Local player is 250ms behind expected -> speed up within +5%
    const behind = evaluateDriftCorrection({
      currentTimeSec: 119.75,
      expectedTimeSec: 120,
      authoritativeRate: 1,
      isPlaying: true,
      currentlySoftCorrecting: false,
      nowPerfMs: 5000,
      lastHardSeekPerfMs: 0,
    });
    expect(behind.action).toBe('soft_rate');
    expect(behind.targetRate).toBeGreaterThan(1);
    expect(behind.targetRate).toBeLessThanOrEqual(1.05);
    expect(behind.nextSoftCorrecting).toBe(true);

    // Local player is 300ms ahead -> slow down within -5%
    const ahead = evaluateDriftCorrection({
      currentTimeSec: 120.3,
      expectedTimeSec: 120,
      authoritativeRate: 1,
      isPlaying: true,
      currentlySoftCorrecting: false,
      nowPerfMs: 5000,
      lastHardSeekPerfMs: 0,
    });
    expect(ahead.action).toBe('soft_rate');
    expect(ahead.targetRate).toBeLessThan(1);
    expect(ahead.targetRate).toBeGreaterThanOrEqual(0.95);
  });

  it('honors hysteresis when exiting soft correction', () => {
    // 70ms drift is inside 100ms deadband, but > 45ms hysteresis exit threshold
    const stillCorrecting = evaluateDriftCorrection({
      currentTimeSec: 120.07,
      expectedTimeSec: 120,
      authoritativeRate: 1,
      isPlaying: true,
      currentlySoftCorrecting: true,
      nowPerfMs: 5000,
      lastHardSeekPerfMs: 0,
    });
    expect(stillCorrecting.action).toBe('soft_rate');

    // 30ms drift exits soft correction
    const settled = evaluateDriftCorrection({
      currentTimeSec: 120.03,
      expectedTimeSec: 120,
      authoritativeRate: 1,
      isPlaying: true,
      currentlySoftCorrecting: true,
      nowPerfMs: 5000,
      lastHardSeekPerfMs: 0,
    });
    expect(settled.action).toBe('none');
    expect(settled.nextSoftCorrecting).toBe(false);
  });

  it('triggers hard seek above 500ms and respects cooldown', () => {
    const hardSeek = evaluateDriftCorrection({
      currentTimeSec: 118.8,
      expectedTimeSec: 120,
      authoritativeRate: 1,
      isPlaying: true,
      currentlySoftCorrecting: false,
      nowPerfMs: 5000,
      lastHardSeekPerfMs: 1000,
    });
    expect(hardSeek.action).toBe('hard_seek');
    expect(hardSeek.seekToSec).toBe(120);

    // Within 2200ms cooldown -> falls back to bounded soft rate rather than seek loop
    const duringCooldown = evaluateDriftCorrection({
      currentTimeSec: 118.8,
      expectedTimeSec: 120,
      authoritativeRate: 1,
      isPlaying: true,
      currentlySoftCorrecting: false,
      nowPerfMs: 6000,
      lastHardSeekPerfMs: 5000,
    });
    expect(duringCooldown.action).toBe('soft_rate');
  });
});

describe('ClockSyncEngine', () => {
  it('filters RTT outliers and tracks monotonic server time accurately', () => {
    const engine = new ClockSyncEngine(10);
    // Low-RTT samples showing server is ~5000ms ahead of perf baseline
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
});

describe('Webcam Bubble Constraints', () => {
  it('clamps bubble size and keeps coordinates inside container bounds', () => {
    const container = { width: 1280, height: 720 };
    expect(clampBubbleSize(40, container)).toBe(BUBBLE_CONSTRAINTS.MIN_SIZE);
    expect(clampBubbleSize(500, container)).toBe(BUBBLE_CONSTRAINTS.MAX_SIZE);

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
