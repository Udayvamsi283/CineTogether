import type {
  FileVerificationInfo,
  LocalMediaMetadata,
  MediaErrorCode,
} from '@cinetogether/shared';
import type {
  EngineCapabilities,
  EnginePlaybackStatistics,
  EngineStateSnapshot,
  HardwareDecodingMode,
  HdrOutputMode,
  NormalizedAudioTrack,
  NormalizedSubtitleTrack,
  PlaybackEngineEvent,
  PlaybackEnginePreference,
} from '@cinetogether/media-engine';

export interface DesktopBinaryDiagnostic {
  available: boolean;
  path: string | null;
  version: string | null;
  source: 'env' | 'bundled' | 'vendor' | 'system' | 'missing';
  blockedReason?: string | null;
}

export interface DesktopRuntimeStatus {
  isDesktop: boolean;
  platform: string;
  arch: string;
  appVersion: string;
  serverUrl: string;
  mpv: DesktopBinaryDiagnostic;
  ffmpeg: DesktopBinaryDiagnostic;
  ffprobe: DesktopBinaryDiagnostic;
  nativeEngineCapabilities: EngineCapabilities;
}

export interface DesktopSettings {
  serverUrl: string;
  playbackEnginePreference: PlaybackEnginePreference;
  hwdec: HardwareDecodingMode;
  hdrMode: HdrOutputMode;
  mpvCustomPath: string;
  ffmpegCustomPath: string;
  ffprobeCustomPath: string;
}

export interface PickedNativeFileResult {
  handleId: string;
  fileName: string;
  fileSize: number;
  mimeType: string;
}

export interface DesktopCaptureSourceItem {
  id: string;
  name: string;
  kind: 'screen' | 'window';
  thumbnailDataUrl: string;
  displayId?: string;
}

export type ConversionStrategy = 'remux' | 'audio_aac' | 'transcode_sdr' | 'transcode_hdr';

export interface ConversionJobState {
  jobId: string;
  status: 'running' | 'completed' | 'failed' | 'cancelled';
  strategy: ConversionStrategy;
  progress: number;
  etaSeconds: number | null;
  outputHandleId?: string;
  outputFileName?: string;
  errorMessage?: string;
}

export interface OverlayBubbleRenderPayload {
  local?: {
    displayName: string;
    cameraEnabled: boolean;
    micEnabled: boolean;
    effectiveMicEnabled: boolean;
    isSpeaking: boolean;
    pushToTalkEnabled: boolean;
    pushToTalkKeyHeld: boolean;
    connected: boolean;
    mirror: boolean;
    frameDataUrl: string | null;
  };
  remote?: {
    id: string;
    displayName: string;
    cameraEnabled: boolean;
    micEnabled: boolean;
    isSpeaking: boolean;
    locallyMuted: boolean;
    connected: boolean;
    frameDataUrl: string | null;
  } | null;
  playback?: {
    loaded: boolean;
    isPlaying: boolean;
    currentTimeSec: number;
    durationSec: number;
    playbackRate: number;
    canControl: boolean;
    title: string | null;
  };
  bubblesGloballyHidden: boolean;
  showSpeakingRing: boolean;
}

export interface DesktopBridgeApi {
  getRuntimeStatus(): Promise<DesktopRuntimeStatus>;
  getSettings(): Promise<DesktopSettings>;
  updateSettings(patch: Partial<DesktopSettings>): Promise<DesktopSettings>;

  pickMovieFile(): Promise<PickedNativeFileResult | null>;
  pickSubtitleFile(): Promise<PickedNativeFileResult | null>;
  probeNativeFile(handleId: string): Promise<LocalMediaMetadata>;
  computeQuickHash(handleId: string): Promise<string>;
  startFullHash(jobId: string, handleId: string): Promise<void>;
  pauseFullHash(jobId: string): Promise<void>;
  resumeFullHash(jobId: string): Promise<void>;
  cancelFullHash(jobId: string): Promise<void>;
  onFullHashEvent(
    cb: (payload: {
      jobId: string;
      type: 'progress' | 'complete' | 'cancelled' | 'paused' | 'resumed' | 'error';
      progress?: number;
      hash?: string;
      message?: string;
    }) => void,
  ): () => void;

  // Native mpv engine controls
  mpvInitialize(): Promise<void>;
  mpvLoadFile(params: {
    handleId: string;
    mediaGeneration: number;
    hwdec: HardwareDecodingMode;
    hdrMode: HdrOutputMode;
    showWindow?: boolean;
  }): Promise<LocalMediaMetadata>;
  mpvPlay(): Promise<void>;
  mpvPause(): Promise<void>;
  mpvSeek(positionSec: number): Promise<void>;
  mpvSetRate(rate: number): Promise<void>;
  mpvSetVolume(volume01: number): Promise<void>;
  mpvSetMuted(muted: boolean): Promise<void>;
  mpvSelectAudioTrack(trackIndex: number): Promise<void>;
  mpvSelectSubtitleTrack(trackIndex: number | null): Promise<void>;
  mpvAddExternalSubtitle(handleId: string): Promise<void>;
  mpvSetAudioDelay(delaySec: number): Promise<void>;
  mpvSetSubtitleDelay(delaySec: number): Promise<void>;
  mpvSetSubtitleVisible(visible: boolean): Promise<void>;
  mpvGetState(): Promise<EngineStateSnapshot | null>;
  mpvGetTracks(): Promise<{
    audioTracks: NormalizedAudioTrack[];
    subtitleTracks: NormalizedSubtitleTrack[];
  }>;
  mpvGetStats(): Promise<EnginePlaybackStatistics | null>;
  mpvDestroy(): Promise<void>;
  onMpvEvent(cb: (event: PlaybackEngineEvent) => void): () => void;

  // FFmpeg local compatibility conversion (Mode B Tier 3 fallback)
  ffmpegStartConversion(params: {
    handleId: string;
    strategy: ConversionStrategy;
    audioTrackIndex?: number;
    subtitleTrackIndex?: number | null;
  }): Promise<ConversionJobState>;
  ffmpegCancelConversion(jobId: string): Promise<void>;
  onConversionEvent(cb: (job: ConversionJobState) => void): () => void;
  readConvertedFileChunk?(handleId: string, offset: number, length: number): Promise<Uint8Array>;
  getConvertedFileUrl(handleId: string): Promise<string | null>;

  // Desktop Capture (Mode C explicit source chooser)
  listCaptureSources(): Promise<DesktopCaptureSourceItem[]>;
  confirmCaptureSource(sourceId: string): Promise<boolean>;

  // Native overlay & shortcut coordination
  syncOverlayState(payload: OverlayBubbleRenderPayload): void;
  setOverlayVisible(visible: boolean): Promise<void>;
  setOverlayInteractive(interactive: boolean): void;
  onOverlayState(cb: (payload: OverlayBubbleRenderPayload) => void): () => void;
  emitOverlayAction(action: {
    type:
      | 'toggle_mic'
      | 'toggle_cam'
      | 'toggle_remote_mute'
      | 'ptt_down'
      | 'ptt_up'
      | 'toggle_bubbles'
      | 'toggle_play_pause'
      | 'seek_delta'
      | 'toggle_fullscreen'
      | 'exit_fullscreen';
    participantId?: string;
    deltaSec?: number;
  }): void;
  onOverlayAction(
    cb: (action: {
      type: string;
      participantId?: string;
      deltaSec?: number;
    }) => void,
  ): () => void;
  setFullscreenMode(fullscreen: boolean): Promise<void>;
  onWindowFocusLost(cb: () => void): () => void;
}

export type { FileVerificationInfo, MediaErrorCode };
