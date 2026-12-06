import type { StreamingQualityPreset, ViewingMode } from '../types/index.js';

export const SYNC_DEFAULTS = {
  /** Drift below this threshold requires no adjustment (ms). */
  DRIFT_DEADBAND_MS: 250,
  /** Drift between deadband and this threshold uses gradual playbackRate adjustment (ms). */
  DRIFT_SOFT_CORRECTION_MAX_MS: 1500,
  /** Maximum temporary relative playbackRate offset (±3%). */
  DRIFT_RATE_OFFSET: 0.03,
  /** Hysteresis threshold to exit soft correction and restore normal rate (ms). */
  DRIFT_HYSTERESIS_EXIT_MS: 140,
  /** Interval for local drift evaluation (ms). */
  DRIFT_EVALUATION_INTERVAL_MS: 2000,
  /** Number of consecutive eligible samples exceeding hard threshold before seeking. */
  HARD_CORRECTION_PERSISTENCE: 3,
  /** Minimum cooldown between automatic hard seeks to avoid oscillation (ms). */
  SEEK_COOLDOWN_MS: 10000,
  /** Post-seek / post-start stabilization window before drift or buffering triggers (ms). */
  POST_SEEK_STABILIZATION_MS: 2500,
  /** Server periodic canonical playback state broadcast interval (ms). */
  SERVER_SNAPSHOT_INTERVAL_MS: 2500,
  /** Default scheduled playback start lead time (ms). */
  SCHEDULED_START_MIN_LEAD_MS: 350,
  SCHEDULED_START_MAX_LEAD_MS: 1800,
  /** Duration tolerance when comparing two files in Stage 1 verification (seconds). */
  DURATION_MATCH_TOLERANCE_SEC: 1.5,
  /** Size of each sampled region for Stage 1 quick fingerprint (bytes). */
  QUICK_HASH_SAMPLE_BYTES: 1024 * 1024, // 1 MiB per region (start, middle, end)
  /** Bounded chunk size for Stage 2 incremental SHA-256 hashing in Web Worker (bytes). */
  FULL_HASH_CHUNK_BYTES: 4 * 1024 * 1024, // 4 MiB chunks
  /** Sustained genuine starvation window before reporting buffering (ms). */
  BUFFERING_DEBOUNCE_MS: 2500,
  /** Disabled by default for local playback stability; opt-in via settings. */
  PAUSE_TOGETHER_ON_BUFFERING_DEFAULT: false,
} as const;

export const ROOM_LIMITS = {
  DEFAULT_CAPACITY: 2,
  MAX_CONFIGURABLE_CAPACITY: 6,
  MAX_DISPLAY_NAME_LENGTH: 40,
  MAX_ROOM_NAME_LENGTH: 60,
  MAX_PASSWORD_LENGTH: 64,
  MAX_CHAT_MESSAGE_LENGTH: 1000,
  MAX_CHAT_HISTORY: 200,
  MAX_MEDIA_TITLE_LENGTH: 240,
  MAX_SUBTITLE_TRACK_BYTES: 10 * 1024 * 1024,
} as const;

export interface QualityPresetSpec {
  id: StreamingQualityPreset;
  label: string;
  maxHeight: number | null;
  minBitrateBps: number;
  defaultBitrateBps: number;
  maxBitrateBps: number;
  maxFramerate: number;
}

export const STREAMING_QUALITY_PRESETS: Record<StreamingQualityPreset, QualityPresetSpec> = {
  auto: {
    id: 'auto',
    label: 'Auto (Adaptive)',
    maxHeight: null,
    minBitrateBps: 1_500_000,
    defaultBitrateBps: 7_500_000,
    maxBitrateBps: 14_000_000,
    maxFramerate: 60,
  },
  '720p': {
    id: '720p',
    label: '720p HD',
    maxHeight: 720,
    minBitrateBps: 2_000_000,
    defaultBitrateBps: 3_000_000,
    maxBitrateBps: 4_000_000,
    maxFramerate: 30,
  },
  '1080p': {
    id: '1080p',
    label: '1080p Full HD',
    maxHeight: 1080,
    minBitrateBps: 5_000_000,
    defaultBitrateBps: 7_500_000,
    maxBitrateBps: 10_000_000,
    maxFramerate: 60,
  },
  '1440p': {
    id: '1440p',
    label: '1440p QHD',
    maxHeight: 1440,
    minBitrateBps: 10_000_000,
    defaultBitrateBps: 14_000_000,
    maxBitrateBps: 18_000_000,
    maxFramerate: 60,
  },
  '4k': {
    id: '4k',
    label: '4K UHD',
    maxHeight: 2160,
    minBitrateBps: 20_000_000,
    defaultBitrateBps: 26_000_000,
    maxBitrateBps: 35_000_000,
    maxFramerate: 60,
  },
};

export const VIEWING_MODE_LABELS: Record<ViewingMode, string> = {
  idle: 'Lobby',
  synchronized_local: 'Synced Local Movie',
  local_stream: 'Local File Stream',
  screen_share: 'Screen Share',
};

export const REACTION_EMOJIS = ['🍿', '❤️', '😂', '😮', '👏', '🔥'] as const;
