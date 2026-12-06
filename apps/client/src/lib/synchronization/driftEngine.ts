import { SYNC_DEFAULTS, type PlaybackState } from '@cinetogether/shared';

export interface DriftCorrectionConfig {
  deadbandMs: number;
  softCorrectionMaxMs: number;
  rateOffset: number;
  hysteresisExitMs: number;
  seekCooldownMs: number;
}

export const DEFAULT_DRIFT_CONFIG: DriftCorrectionConfig = {
  deadbandMs: SYNC_DEFAULTS.DRIFT_DEADBAND_MS,
  softCorrectionMaxMs: SYNC_DEFAULTS.DRIFT_SOFT_CORRECTION_MAX_MS,
  rateOffset: SYNC_DEFAULTS.DRIFT_RATE_OFFSET,
  hysteresisExitMs: SYNC_DEFAULTS.DRIFT_HYSTERESIS_EXIT_MS,
  seekCooldownMs: SYNC_DEFAULTS.SEEK_COOLDOWN_MS,
};

export interface DriftDecision {
  action: 'none' | 'soft_rate' | 'hard_seek';
  /** Positive means local player is ahead; negative means local player is behind. */
  driftMs: number;
  targetRate: number;
  seekToSec?: number;
  nextSoftCorrecting: boolean;
}

/**
 * Computes the expected authoritative playback position in seconds at a given
 * estimated server timestamp (ms), clamping to [0, duration] when duration is known.
 */
export function computeExpectedPlaybackPosition(
  state: PlaybackState,
  estimatedServerNowMs: number,
  durationSec?: number,
): number {
  let rawPos = state.position;
  if (state.isPlaying) {
    const elapsedSec = Math.max(0, (estimatedServerNowMs - state.updatedAt) / 1000);
    rawPos = state.position + elapsedSec * state.playbackRate;
  }
  const nonNegative = Math.max(0, rawPos);
  if (durationSec !== undefined && Number.isFinite(durationSec) && durationSec > 0) {
    return Math.min(nonNegative, durationSec);
  }
  return nonNegative;
}

/**
 * Evaluates whether the local HTML5 video element needs rate adjustment,
 * a hard seek, or no correction at all.
 */
export function evaluateDriftCorrection(params: {
  currentTimeSec: number;
  expectedTimeSec: number;
  authoritativeRate: number;
  isPlaying: boolean;
  currentlySoftCorrecting: boolean;
  nowPerfMs: number;
  lastHardSeekPerfMs: number;
  config?: DriftCorrectionConfig;
}): DriftDecision {
  const cfg = params.config ?? DEFAULT_DRIFT_CONFIG;
  const driftSec = params.currentTimeSec - params.expectedTimeSec;
  const driftMs = driftSec * 1000;
  const absDriftMs = Math.abs(driftMs);

  // When paused, hard-seek if visibly off (> 120ms), otherwise keep paused cleanly
  if (!params.isPlaying) {
    if (absDriftMs > 120 && params.nowPerfMs - params.lastHardSeekPerfMs >= 350) {
      return {
        action: 'hard_seek',
        driftMs,
        targetRate: params.authoritativeRate,
        seekToSec: params.expectedTimeSec,
        nextSoftCorrecting: false,
      };
    }
    return {
      action: 'none',
      driftMs,
      targetRate: params.authoritativeRate,
      nextSoftCorrecting: false,
    };
  }

  // Hard seek for large drift (> 500 ms default) respecting cooldown
  if (absDriftMs > cfg.softCorrectionMaxMs) {
    if (params.nowPerfMs - params.lastHardSeekPerfMs >= cfg.seekCooldownMs) {
      return {
        action: 'hard_seek',
        driftMs,
        targetRate: params.authoritativeRate,
        seekToSec: params.expectedTimeSec,
        nextSoftCorrecting: false,
      };
    }
    // During seek cooldown, fall back to bounded soft correction
    const factor = driftMs < 0 ? 1 + cfg.rateOffset : 1 - cfg.rateOffset;
    return {
      action: 'soft_rate',
      driftMs,
      targetRate: clampPlaybackRate(params.authoritativeRate * factor),
      nextSoftCorrecting: true,
    };
  }

  // Hysteresis: if already soft-correcting, keep correcting until inside hysteresis exit threshold
  const enterThreshold = params.currentlySoftCorrecting ? cfg.hysteresisExitMs : cfg.deadbandMs;

  if (absDriftMs <= enterThreshold) {
    return {
      action: 'none',
      driftMs,
      targetRate: params.authoritativeRate,
      nextSoftCorrecting: false,
    };
  }

  // Soft correction: scale adjustment proportionally within [0.5 * rateOffset .. rateOffset]
  const normalized = Math.min(1, absDriftMs / cfg.softCorrectionMaxMs);
  const delta = cfg.rateOffset * Math.max(0.45, normalized);
  const multiplier = driftMs < 0 ? 1 + delta : 1 - delta;

  return {
    action: 'soft_rate',
    driftMs,
    targetRate: clampPlaybackRate(params.authoritativeRate * multiplier),
    nextSoftCorrecting: true,
  };
}

function clampPlaybackRate(rate: number): number {
  return Math.max(0.5, Math.min(2.5, Number(rate.toFixed(3))));
}
