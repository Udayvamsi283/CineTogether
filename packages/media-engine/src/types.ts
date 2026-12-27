import type {
  LocalMediaMetadata,
  MediaAudioTrackInfo,
  MediaErrorCode,
  MediaSubtitleTrackInfo,
} from '@cinetogether/shared';

export type PlaybackEngineKind = 'browser' | 'native_mpv';
export type PlaybackEnginePreference = 'auto' | 'native_mpv' | 'browser';
export type HardwareDecodingMode = 'auto-safe' | 'yes' | 'no';
export type HdrOutputMode = 'auto' | 'passthrough' | 'tonemap';

export interface EngineCapabilities {
  kind: PlaybackEngineKind;
  available: boolean;
  supportsHevc10Bit: boolean;
  supportsAc3Dts: boolean;
  supportsEmbeddedAssPgs: boolean;
  supportsAudioTrackSwitching: boolean;
  supportsSubDelay: boolean;
  supportsAudioDelay: boolean;
  unavailableReason?: string | null;
}

export interface NormalizedAudioTrack extends MediaAudioTrackInfo {
  selected: boolean;
  defaultTrack?: boolean;
}

export interface NormalizedSubtitleTrack extends MediaSubtitleTrackInfo {
  selected: boolean;
  external?: boolean;
  defaultTrack?: boolean;
}

export interface EnginePlaybackStatistics {
  engine: PlaybackEngineKind;
  activeDecoder: string | null;
  droppedFrames: number | null;
  totalFrames: number | null;
  estimatedFps: number | null;
  videoBitrateKbps: number | null;
  audioBitrateKbps: number | null;
  bufferingMs: number;
  pausedForCache: boolean;
}

export interface EngineStateSnapshot {
  engine: PlaybackEngineKind;
  loaded: boolean;
  paused: boolean;
  seeking: boolean;
  ended: boolean;
  buffering: boolean;
  currentTimeSec: number;
  durationSec: number;
  playbackRate: number;
  volume: number;
  muted: boolean;
  audioDelaySec: number;
  subtitleDelaySec: number;
  subtitleVisible: boolean;
  readyState: number;
  metadata: LocalMediaMetadata | null;
  audioTracks: NormalizedAudioTrack[];
  subtitleTracks: NormalizedSubtitleTrack[];
  stats: EnginePlaybackStatistics;
  lastUpdatedAtPerfMs: number;
}

export type PlaybackEngineEvent =
  | { type: 'file_loaded'; metadata: LocalMediaMetadata }
  | { type: 'playback_initialized'; durationSec: number }
  | { type: 'first_frame' }
  | { type: 'play' }
  | { type: 'playing' }
  | { type: 'pause' }
  | { type: 'seeking' }
  | { type: 'seeked'; positionSec: number }
  | { type: 'playback_restart' }
  | { type: 'ended' }
  | { type: 'buffering'; isBuffering: boolean }
  | { type: 'tracks_changed'; audioTracks: NormalizedAudioTrack[]; subtitleTracks: NormalizedSubtitleTrack[] }
  | { type: 'time_update'; currentTimeSec: number; durationSec: number }
  | { type: 'error'; code: MediaErrorCode; message: string }
  | { type: 'crashed'; message: string };

export interface EngineLoadSourceOptions {
  file?: File;
  objectUrl?: string;
  nativeFileHandleId?: string;
  mediaGeneration: number;
  hwdec?: HardwareDecodingMode;
  hdrMode?: HdrOutputMode;
}

export interface PlaybackEngine {
  readonly kind: PlaybackEngineKind;
  initialize(): Promise<void>;
  loadFile(options: EngineLoadSourceOptions): Promise<LocalMediaMetadata>;
  play(): Promise<void>;
  pause(): Promise<void>;
  seek(positionSec: number): Promise<void>;
  setPlaybackRate(rate: number): Promise<void>;
  setVolume(volume01: number): Promise<void>;
  setMuted(muted: boolean): Promise<void>;
  getCurrentTime(): number;
  getDuration(): number;
  getPlaybackState(): EngineStateSnapshot;
  getAudioTracks(): NormalizedAudioTrack[];
  selectAudioTrack(trackIndex: number): Promise<void>;
  getSubtitleTracks(): NormalizedSubtitleTrack[];
  selectSubtitleTrack(trackIndex: number | null): Promise<void>;
  addExternalSubtitle(params: { file?: File; nativePathHandleId?: string; label: string }): Promise<void>;
  setAudioDelay?(delaySec: number): Promise<void>;
  setSubtitleDelay?(delaySec: number): Promise<void>;
  setSubtitleVisible?(visible: boolean): Promise<void>;
  getMediaInformation(): LocalMediaMetadata | null;
  getPlaybackStatistics(): EnginePlaybackStatistics;
  onEvent(listener: (event: PlaybackEngineEvent) => void): () => void;
  destroy(): Promise<void>;
}
