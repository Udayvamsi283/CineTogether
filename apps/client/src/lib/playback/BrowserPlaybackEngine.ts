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

interface ExperimentalAudioTrackList {
  length: number;
  [index: number]: { id?: string; label?: string; language?: string; enabled: boolean };
}

/**
 * HTMLVideoElement adapter implementing the shared PlaybackEngine contract
 * for Web browsers and Browser-engine mode on Desktop.
 */
export class BrowserPlaybackEngine implements PlaybackEngine {
  readonly kind = 'browser' as const;
  private video: HTMLVideoElement | null = null;
  private metadata: LocalMediaMetadata | null = null;
  private listeners = new Set<(ev: PlaybackEngineEvent) => void>();
  private cleanupVideoListeners: (() => void) | null = null;

  attachVideoElement(video: HTMLVideoElement | null): void {
    if (this.video === video) return;
    this.cleanupVideoListeners?.();
    this.cleanupVideoListeners = null;
    this.video = video;
    if (!video) return;

    const onPlay = () => this.emit({ type: 'play' });
    const onPlaying = () => this.emit({ type: 'playing' });
    const onPause = () => this.emit({ type: 'pause' });
    const onSeeking = () => this.emit({ type: 'seeking' });
    const onSeeked = () => this.emit({ type: 'seeked', positionSec: video.currentTime });
    const onEnded = () => this.emit({ type: 'ended' });
    const onWaiting = () => this.emit({ type: 'buffering', isBuffering: true });
    const onCanPlay = () => this.emit({ type: 'buffering', isBuffering: false });
    const onTimeUpdate = () =>
      this.emit({
        type: 'time_update',
        currentTimeSec: video.currentTime,
        durationSec: Number.isFinite(video.duration) ? video.duration : 0,
      });

    video.addEventListener('play', onPlay);
    video.addEventListener('playing', onPlaying);
    video.addEventListener('pause', onPause);
    video.addEventListener('seeking', onSeeking);
    video.addEventListener('seeked', onSeeked);
    video.addEventListener('ended', onEnded);
    video.addEventListener('waiting', onWaiting);
    video.addEventListener('canplay', onCanPlay);
    video.addEventListener('timeupdate', onTimeUpdate);

    this.cleanupVideoListeners = () => {
      video.removeEventListener('play', onPlay);
      video.removeEventListener('playing', onPlaying);
      video.removeEventListener('pause', onPause);
      video.removeEventListener('seeking', onSeeking);
      video.removeEventListener('seeked', onSeeked);
      video.removeEventListener('ended', onEnded);
      video.removeEventListener('waiting', onWaiting);
      video.removeEventListener('canplay', onCanPlay);
      video.removeEventListener('timeupdate', onTimeUpdate);
    };
  }

  private emit(ev: PlaybackEngineEvent): void {
    for (const cb of this.listeners) cb(ev);
  }

  async initialize(): Promise<void> {}

  async loadFile(options: EngineLoadSourceOptions): Promise<LocalMediaMetadata> {
    if (this.video && options.objectUrl && this.video.getAttribute('src') !== options.objectUrl) {
      this.video.src = options.objectUrl;
    }
    return (
      this.metadata ?? {
        fileName: options.file?.name ?? 'movie',
        fileSize: options.file?.size ?? 0,
        mimeType: options.file?.type ?? '',
        duration: this.getDuration(),
        width: this.video?.videoWidth ?? 0,
        height: this.video?.videoHeight ?? 0,
        codecCompatible: true,
        activeEngine: 'browser',
      }
    );
  }

  setMetadata(meta: LocalMediaMetadata | null): void {
    this.metadata = meta;
  }

  async play(): Promise<void> {
    if (this.video) {
      await this.video.play();
    }
  }

  async pause(): Promise<void> {
    this.video?.pause();
  }

  async seek(positionSec: number): Promise<void> {
    if (this.video) {
      this.video.currentTime = Math.max(0, positionSec);
    }
  }

  async setPlaybackRate(rate: number): Promise<void> {
    if (this.video) {
      this.video.playbackRate = rate;
    }
  }

  async setVolume(volume01: number): Promise<void> {
    if (this.video) {
      this.video.volume = Math.max(0, Math.min(1, volume01));
    }
  }

  async setMuted(muted: boolean): Promise<void> {
    if (this.video) {
      this.video.muted = muted;
    }
  }

  getCurrentTime(): number {
    return this.video?.currentTime ?? 0;
  }

  getDuration(): number {
    const d = this.video?.duration ?? 0;
    return Number.isFinite(d) ? d : 0;
  }

  getPlaybackStatistics(): EnginePlaybackStatistics {
    const q =
      this.video && typeof this.video.getVideoPlaybackQuality === 'function'
        ? this.video.getVideoPlaybackQuality()
        : null;
    return {
      engine: 'browser',
      activeDecoder: 'Browser HTMLVideoElement',
      droppedFrames: q?.droppedVideoFrames ?? null,
      totalFrames: q?.totalVideoFrames ?? null,
      estimatedFps: this.metadata?.frameRate ?? null,
      videoBitrateKbps: this.metadata?.videoBitrateKbps ?? null,
      audioBitrateKbps: null,
      bufferingMs: 0,
      pausedForCache: Boolean(this.video && this.video.readyState < 3 && !this.video.paused),
    };
  }

  getAudioTracks(): NormalizedAudioTrack[] {
    const list = (this.video as (HTMLVideoElement & { audioTracks?: ExperimentalAudioTrackList }) | null)
      ?.audioTracks;
    if (!list || list.length === 0) return [];
    const out: NormalizedAudioTrack[] = [];
    for (let i = 0; i < list.length; i += 1) {
      const t = list[i]!;
      out.push({
        index: i,
        codec: 'Browser Audio',
        language: t.language || 'und',
        label: t.label || `Track ${i + 1}`,
        selected: Boolean(t.enabled),
      });
    }
    return out;
  }

  async selectAudioTrack(trackIndex: number): Promise<void> {
    const list = (this.video as (HTMLVideoElement & { audioTracks?: ExperimentalAudioTrackList }) | null)
      ?.audioTracks;
    if (!list) return;
    for (let i = 0; i < list.length; i += 1) {
      list[i]!.enabled = i === trackIndex;
    }
  }

  getSubtitleTracks(): NormalizedSubtitleTrack[] {
    return [];
  }

  async selectSubtitleTrack(): Promise<void> {}
  async addExternalSubtitle(): Promise<void> {}

  getMediaInformation(): LocalMediaMetadata | null {
    return this.metadata;
  }

  getPlaybackState(): EngineStateSnapshot {
    const v = this.video;
    return {
      engine: 'browser',
      loaded: Boolean(v?.getAttribute('src') || v?.srcObject),
      paused: v?.paused ?? true,
      seeking: v?.seeking ?? false,
      ended: v?.ended ?? false,
      buffering: Boolean(v && !v.paused && v.readyState < 3),
      currentTimeSec: v?.currentTime ?? 0,
      durationSec: this.getDuration(),
      playbackRate: v?.playbackRate ?? 1,
      volume: v?.volume ?? 0.9,
      muted: v?.muted ?? false,
      audioDelaySec: 0,
      subtitleDelaySec: 0,
      subtitleVisible: true,
      readyState: v?.readyState ?? 0,
      metadata: this.metadata,
      audioTracks: this.getAudioTracks(),
      subtitleTracks: [],
      stats: this.getPlaybackStatistics(),
      lastUpdatedAtPerfMs: performance.now(),
    };
  }

  onEvent(listener: (event: PlaybackEngineEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  async destroy(): Promise<void> {
    this.cleanupVideoListeners?.();
    this.cleanupVideoListeners = null;
    this.video = null;
    this.listeners.clear();
  }
}
