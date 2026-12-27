import type {
  EngineCapabilities,
  PlaybackEngineKind,
  PlaybackEnginePreference,
} from './types.js';

export interface EngineSelectionDecision {
  chosen: PlaybackEngineKind;
  reason: string;
}

/**
 * Selects the best playback engine without changing engines mid-playback unless
 * explicitly triggered on idle/file replacement.
 */
export function selectPlaybackEngine(params: {
  preference: PlaybackEnginePreference;
  nativeAvailable: boolean;
  browserCapabilities: EngineCapabilities;
  nativeCapabilities: EngineCapabilities;
}): EngineSelectionDecision {
  const { preference, nativeAvailable, nativeCapabilities } = params;

  if (preference === 'browser') {
    return {
      chosen: 'browser',
      reason: 'User explicitly selected browser HTML5 playback engine.',
    };
  }

  if (preference === 'native_mpv') {
    if (nativeAvailable && nativeCapabilities.available) {
      return {
        chosen: 'native_mpv',
        reason: 'User selected native mpv playback engine.',
      };
    }
    return {
      chosen: 'browser',
      reason:
        nativeCapabilities.unavailableReason ||
        'Native mpv engine is unavailable; falling back to browser playback.',
    };
  }

  // 'auto': prefer native mpv when available in Desktop edition for universal codec support
  if (nativeAvailable && nativeCapabilities.available) {
    return {
      chosen: 'native_mpv',
      reason: 'Auto mode selected native mpv engine (supports MKV, HEVC 10-bit, Dolby/DTS, ASS/PGS).',
    };
  }

  return {
    chosen: 'browser',
    reason: 'Using browser HTML5 video engine.',
  };
}
