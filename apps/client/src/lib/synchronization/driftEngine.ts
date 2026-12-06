import { SYNC_DEFAULTS, type PlaybackState } from '@cinetogether/shared';

export interface DriftCorrectionConfig {
  deadbandMs: number;
  softCorrectionMaxMs: number;
  rateOffset: number;
  hysteresisExitMs: number;
  seekCooldownMs: number;
  stabilizationMs: number;
  hardPersistenceRequired: number;
}

export const DEFAULT_DRIFT_CONFIG: DriftCorrectionConfig = {
  deadbandMs: SYNC_DEFAULTS.DRIFT_DEADBAND_MS,
  softCorrectionMaxMs: SYNC_DEFAULTS.DRIFT_SOFT_CORRECTION_MAX_MS,
  rateOffset: SYNC_DEFAULTS.DRIFT_RATE_OFFSET,
  hysteresisExitMs: SYNC_DEFAULTS.DRIFT_HYSTERESIS_EXIT_MS,
  seekCooldownMs: SYNC_DEFAULTS.SEEK_COOLDOWN_MS,
  stabilizationMs: SYNC_DEFAULTS.POST_SEEK_STABILIZATION_MS,
  hardPersistenceRequired: SYNC_DEFAULTS.HARD_CORRECTION_PERSISTENCE,
};

export interface DriftDecision {
  action: 'none' | 'soft_rate' | 'hard_seek';
  /** Positive means local player is ahead; negative means local player is behind. */
  driftMs: number;
  targetRate: number;
  seekToSec?: number;
  nextSoftCorrecting: boolean;
  nextHardDriftStreak: number;
  reason: string;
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
 * a hard seek, or no correction at all — prioritizing uninterrupted local playback.
 */
export function evaluateDriftCorrection(params: {
  currentTimeSec: number;
  expectedTimeSec: number;
  authoritativeRate: number;
  isPlaying: boolean;
  isVideoSeeking?: boolean;
  readyState?: number;
  currentlySoftCorrecting: boolean;
  consecutiveHardDriftSamples?: number;
  nowPerfMs: number;
  lastHardSeekPerfMs: number;
  lastSeekOrStartPerfMs?: number;
  config?: DriftCorrectionConfig;
}): DriftDecision {
  const cfg = params.config ?? DEFAULT_DRIFT_CONFIG;
  const driftSec = params.currentTimeSec - params.expectedTimeSec;
  const driftMs = driftSec * 1000;
  const absDriftMs = Math.abs(driftMs);
  const streak = params.consecutiveHardDriftSamples ?? 0;

  // Suspend automatic evaluation while browser is mid-seek or lacks current frame data
  if (params.isVideoSeeking) {
    return {
      action: 'none',
      driftMs,
      targetRate: params.authoritativeRate,
      nextSoftCorrecting: false,
      nextHardDriftStreak: 0,
      reason: 'suspended_while_seeking',
    };
  }

  if (params.readyState !== undefined && params.readyState < 2) {
    return {
      action: 'none',
      driftMs,
      targetRate: params.authoritativeRate,
      nextSoftCorrecting: false,
      nextHardDriftStreak: 0,
      reason: 'suspended_insufficient_ready_state',
    };
  }

  // Suspend automatic drift corrections during post-seek / post-start stabilization window
  if (
    params.lastSeekOrStartPerfMs !== undefined &&
    params.nowPerfMs - params.lastSeekOrStartPerfMs < cfg.stabilizationMs
  ) {
    return {
      action: 'none',
      driftMs,
      targetRate: params.authoritativeRate,
      nextSoftCorrecting: false,
      nextHardDriftStreak: 0,
      reason: 'suspended_post_seek_stabilization',
    };
  }

  // When paused, hard-seek only if visibly off (> 250ms) and not recently seeked
  if (!params.isPlaying) {
    if (absDriftMs > cfg.deadbandMs && params.nowPerfMs - params.lastHardSeekPerfMs >= 500) {
      return {
        action: 'hard_seek',
        driftMs,
        targetRate: params.authoritativeRate,
        seekToSec: params.expectedTimeSec,
        nextSoftCorrecting: false,
        nextHardDriftStreak: 0,
        reason: 'paused_position_alignment',
      };
    }
    return {
      action: 'none',
      driftMs,
      targetRate: params.authoritativeRate,
      nextSoftCorrecting: false,
      nextHardDriftStreak: 0,
      reason: 'paused_within_deadband',
    };
  }

  // Large drift (> 1500 ms default): require sustained persistence across consecutive samples
  if (absDriftMs > cfg.softCorrectionMaxMs) {
    const nextStreak = streak + 1;
    const cooldownElapsed = params.nowPerfMs - params.lastHardSeekPerfMs >= cfg.seekCooldownMs;
    const meaningfulJump = Math.abs(params.expectedTimeSec - params.currentTimeSec) > 0.5;

    if (nextStreak >= cfg.hardPersistenceRequired && cooldownElapsed && meaningfulJump) {
      return {
        action: 'hard_seek',
        driftMs,
        targetRate: params.authoritativeRate,
        seekToSec: params.expectedTimeSec,
        nextSoftCorrecting: false,
        nextHardDriftStreak: 0,
        reason: 'persistent_large_drift',
      };
    }

    // Before persistence threshold or during cooldown, apply gentle ±3% rate nudge
    const factor = driftMs < 0 ? 1 + cfg.rateOffset : 1 - cfg.rateOffset;
    return {
      action: 'soft_rate',
      driftMs,
      targetRate: clampPlaybackRate(params.authoritativeRate * factor),
      nextSoftCorrecting: true,
      nextHardDriftStreak: nextStreak,
      reason: cooldownElapsed ? 'awaiting_hard_seek_persistence' : 'seek_cooldown_soft_rate',
    };
  }

  // Hysteresis: keep soft correcting until drift settles inside hysteresis exit threshold
  const enterThreshold = params.currentlySoftCorrecting ? cfg.hysteresisExitMs : cfg.deadbandMs;

  if (absDriftMs <= enterThreshold) {
    return {
      action: 'none',
      driftMs,
      targetRate: params.authoritativeRate,
      nextSoftCorrecting: false,
      nextHardDriftStreak: 0,
      reason: 'within_deadband',
    };
  }

  // Soft correction: scale adjustment gently within [0.5 * rateOffset .. rateOffset] (±3% max)
  const normalized = Math.min(1, absDriftMs / cfg.softCorrectionMaxMs);
  const delta = cfg.rateOffset * Math.max(0.5, normalized);
  const multiplier = driftMs < 0 ? 1 + delta : 1 - delta;

  return {
    action: 'soft_rate',
    driftMs,
    targetRate: clampPlaybackRate(params.authoritativeRate * multiplier),
    nextSoftCorrecting: true,
    nextHardDriftStreak: 0,
    reason: driftMs < 0 ? 'soft_catchup' : 'soft_slowdown',
  };
}

function clampPlaybackRate(rate: number): number {
  return Math.max(0.5, Math.min(2.5, Number(rate.toFixed(3))));
}
