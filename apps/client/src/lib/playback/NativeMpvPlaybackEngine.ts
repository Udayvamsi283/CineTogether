import type { LocalMediaMetadata } from '@cinetogether/shared';
import type {
  EngineLoadSourceOptions,
  EnginePlaybackStatistics,
  EngineStateSnapshot,
  NormalizedAudioTrack,
  NormalizedSubtitleTrack,
  PlaybackEngine,
  PlaybackEngineEvent,
} from '@cinetogether/media-engine';
import { getDesktopBridge } from '@/lib/desktop/desktopBridge';

/**
 * Renderer-side adapter communicating with Electron's managed NativeMpvEngine
 * over typed, context-isolated preload IPC.
 */
export class NativeMpvPlaybackEngine implements PlaybackEngine {
  readonly kind = 'native_mpv' as const;
  private listeners = new Set<(ev: PlaybackEngineEvent) => void>();
  private unsubscribeIpc: (() => void) | null = null;
  private cachedState: EngineStateSnapshot = {
    engine: 'native_mpv',
    loaded: false,
    paused: true,
    seeking: false,
    ended: false,
    buffering: false,
    currentTimeSec: 0,
    durationSec: 0,
    playbackRate: 1,
    volume: 0.9,
    muted: false,
    audioDelaySec: 0,
    subtitleDelaySec: 0,
    subtitleVisible: true,
    readyState: 0,
    metadata: null,
    audioTracks: [],
    subtitleTracks: [],
    stats: {
      engine: 'native_mpv',
      activeDecoder: null,
      droppedFrames: null,
      totalFrames: null,
      estimatedFps: null,
      videoBitrateKbps: null,
      audioBitrateKbps: null,
      bufferingMs: 0,
      pausedForCache: false,
    },
    lastUpdatedAtPerfMs: 0,
  };

  private emit(ev: PlaybackEngineEvent): void {
    for (const cb of this.listeners) cb(ev);
  }

  async initialize(): Promise<void> {
    const bridge = getDesktopBridge();
    if (!bridge) {
      throw new Error('Desktop bridge unavailable.');
    }
    if (!this.unsubscribeIpc) {
      this.unsubscribeIpc = bridge.onMpvEvent((ev) => {
        this.applyEventToLocalCache(ev);
        this.emit(ev);
      });
    }
    await bridge.mpvInitialize();
  }

  private applyEventToLocalCache(ev: PlaybackEngineEvent): void {
    this.cachedState.lastUpdatedAtPerfMs = performance.now();
    switch (ev.type) {
      case 'file_loaded':
        this.cachedState.loaded = true;
        this.cachedState.ended = false;
        this.cachedState.readyState = 4;
        this.cachedState.metadata = ev.metadata;
        break;
      case 'playback_initialized':
        this.cachedState.durationSec = ev.durationSec;
        break;
      case 'play':
      case 'playing':
        this.cachedState.paused = false;
        break;
      case 'pause':
        this.cachedState.paused = true;
        break;
      case 'seeking':
        this.cachedState.seeking = true;
        break;
      case 'seeked':
        this.cachedState.seeking = false;
        this.cachedState.currentTimeSec = ev.positionSec;
        break;
      case 'ended':
        this.cachedState.ended = true;
        this.cachedState.paused = true;
        break;
      case 'buffering':
        this.cachedState.buffering = ev.isBuffering;
        this.cachedState.stats.pausedForCache = ev.isBuffering;
        break;
      case 'tracks_changed':
        this.cachedState.audioTracks = ev.audioTracks;
        this.cachedState.subtitleTracks = ev.subtitleTracks;
        break;
      case 'time_update':
        this.cachedState.currentTimeSec = ev.currentTimeSec;
        this.cachedState.durationSec = ev.durationSec;
        break;
      case 'crashed':
        this.cachedState.loaded = false;
        this.cachedState.paused = true;
        break;
      default:
        break;
    }
  }

  async loadFile(options: EngineLoadSourceOptions): Promise<LocalMediaMetadata> {
    const bridge = getDesktopBridge();
    if (!bridge || !options.nativeFileHandleId) {
      throw new Error('Native file handle required for mpv engine.');
    }
    await this.initialize();
    const meta = await bridge.mpvLoadFile({
      handleId: options.nativeFileHandleId,
      mediaGeneration: options.mediaGeneration,
      hwdec: options.hwdec ?? 'auto-safe',
      hdrMode: options.hdrMode ?? 'auto',
      showWindow: true,
    });
    const full = await bridge.mpvGetState();
    if (full) {
      this.cachedState = { ...full, lastUpdatedAtPerfMs: performance.now() };
    } else {
      this.cachedState.metadata = meta;
      this.cachedState.loaded = true;
      this.cachedState.readyState = 4;
    }
    return meta;
  }

  async play(): Promise<void> {
    await getDesktopBridge()?.mpvPlay();
    this.cachedState.paused = false;
  }

  async pause(): Promise<void> {
    await getDesktopBridge()?.mpvPause();
    this.cachedState.paused = true;
  }

  async seek(positionSec: number): Promise<void> {
    const clamped = Math.max(0, positionSec);
    await getDesktopBridge()?.mpvSeek(clamped);
    this.cachedState.currentTimeSec = clamped;
  }

  async setPlaybackRate(rate: number): Promise<void> {
    await getDesktopBridge()?.mpvSetRate(rate);
    this.cachedState.playbackRate = rate;
  }

  async setVolume(volume01: number): Promise<void> {
    await getDesktopBridge()?.mpvSetVolume(volume01);
    this.cachedState.volume = volume01;
  }

  async setMuted(muted: boolean): Promise<void> {
    await getDesktopBridge()?.mpvSetMuted(muted);
    this.cachedState.muted = muted;
  }

  getCurrentTime(): number {
    return this.cachedState.currentTimeSec;
  }

  getDuration(): number {
    return this.cachedState.durationSec;
  }

  getPlaybackState(): EngineStateSnapshot {
    return { ...this.cachedState };
  }

  getAudioTracks(): NormalizedAudioTrack[] {
    return this.cachedState.audioTracks;
  }

  async selectAudioTrack(trackIndex: number): Promise<void> {
    await getDesktopBridge()?.mpvSelectAudioTrack(trackIndex);
  }

  getSubtitleTracks(): NormalizedSubtitleTrack[] {
    return this.cachedState.subtitleTracks;
  }

  async selectSubtitleTrack(trackIndex: number | null): Promise<void> {
    await getDesktopBridge()?.mpvSelectSubtitleTrack(trackIndex);
  }

  async addExternalSubtitle(params: {
    file?: File;
    nativePathHandleId?: string;
    label: string;
  }): Promise<void> {
    if (params.nativePathHandleId) {
      await getDesktopBridge()?.mpvAddExternalSubtitle(params.nativePathHandleId);
    }
  }

  async setAudioDelay(delaySec: number): Promise<void> {
    await getDesktopBridge()?.mpvSetAudioDelay(delaySec);
    this.cachedState.audioDelaySec = delaySec;
  }

  async setSubtitleDelay(delaySec: number): Promise<void> {
    await getDesktopBridge()?.mpvSetSubtitleDelay(delaySec);
    this.cachedState.subtitleDelaySec = delaySec;
  }

  async setSubtitleVisible(visible: boolean): Promise<void> {
    await getDesktopBridge()?.mpvSetSubtitleVisible(visible);
    this.cachedState.subtitleVisible = visible;
  }

  getMediaInformation(): LocalMediaMetadata | null {
    return this.cachedState.metadata;
  }

  getPlaybackStatistics(): EnginePlaybackStatistics {
    return this.cachedState.stats;
  }

  onEvent(listener: (event: PlaybackEngineEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  async refreshFromMain(): Promise<EngineStateSnapshot | null> {
    const snap = await getDesktopBridge()?.mpvGetState();
    if (snap) {
      this.cachedState = { ...snap, lastUpdatedAtPerfMs: performance.now() };
    }
    return snap ?? null;
  }

  async destroy(): Promise<void> {
    this.unsubscribeIpc?.();
    this.unsubscribeIpc = null;
    await getDesktopBridge()?.mpvDestroy();
    this.listeners.clear();
  }
}
