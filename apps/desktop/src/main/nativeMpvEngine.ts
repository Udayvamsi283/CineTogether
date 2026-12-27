import { spawn, type ChildProcess } from 'node:child_process';
import crypto from 'node:crypto';
import type { LocalMediaMetadata } from '@cinetogether/shared';
import type {
  EngineStateSnapshot,
  HardwareDecodingMode,
  HdrOutputMode,
  NormalizedAudioTrack,
  NormalizedSubtitleTrack,
  PlaybackEngineEvent,
} from '@cinetogether/media-engine';
import { MpvIpcClient, type MpvIpcEventMessage } from './mpvIpcClient.js';

interface MpvRawTrack {
  id: number;
  type: 'video' | 'audio' | 'sub';
  title?: string;
  lang?: string;
  codec?: string;
  selected?: boolean;
  default?: boolean;
  external?: boolean;
  'demux-channel-count'?: number;
  'demux-w'?: number;
  'demux-h'?: number;
  'demux-fps'?: number;
}

interface MpvVideoParams {
  w?: number;
  h?: number;
  pixelformat?: string;
  hwdec?: string;
  colormatrix?: string;
  primaries?: string;
  gamma?: string;
}

export interface NativeMpvSpawnOptions {
  mpvPath: string;
  hwdec?: HardwareDecodingMode;
  hdrMode?: HdrOutputMode;
  pipePrefix?: string;
}

export function buildMpvPipePath(prefix = 'cinetogether-mpv'): string {
  const id = crypto.randomBytes(8).toString('hex');
  if (process.platform === 'win32') {
    return `\\\\.\\pipe\\${prefix}-${process.pid}-${id}`;
  }
  return `/tmp/${prefix}-${process.pid}-${id}.sock`;
}

export function buildMpvLaunchArgs(params: {
  pipePath: string;
  hwdec: HardwareDecodingMode;
  hdrMode: HdrOutputMode;
  showWindow?: boolean;
}): string[] {
  const args = [
    '--idle=yes',
    '--keep-open=yes',
    `--force-window=${params.showWindow === false ? 'no' : 'yes'}`,
    '--no-config',
    '--no-ytdl',
    '--load-scripts=no',
    '--osc=no',
    '--osd-level=0',
    '--input-default-bindings=no',
    '--input-builtin-bindings=no',
    '--title=CineTogether Native Player',
    `--hwdec=${params.hwdec}`,
    `--input-ipc-server=${params.pipePath}`,
  ];

  if (params.hdrMode === 'tonemap') {
    args.push('--target-colorspace-hint=no', '--tone-mapping=bt.2446a');
  } else if (params.hdrMode === 'passthrough') {
    args.push('--target-colorspace-hint=yes');
  } else {
    args.push('--target-colorspace-hint=auto');
  }

  return args;
}

export class NativeMpvEngine {
  private child: ChildProcess | null = null;
  private ipc: MpvIpcClient | null = null;
  private pipePath: string | null = null;
  private initializingPromise: Promise<void> | null = null;
  private shuttingDown = false;
  private loadedFileGeneration = 0;

  private readonly eventListeners = new Set<(ev: PlaybackEngineEvent) => void>();
  private pendingLoadWaiters: Array<{
    resolve: () => void;
    reject: (err: Error) => void;
    timer: ReturnType<typeof setTimeout>;
  }> = [];

  private state: EngineStateSnapshot = {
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

  private bufferingStartedAtMs: number | null = null;
  private currentHwdec: HardwareDecodingMode = 'auto-safe';
  private currentHdrMode: HdrOutputMode = 'auto';

  constructor(private readonly options: NativeMpvSpawnOptions) {
    if (options.hwdec) this.currentHwdec = options.hwdec;
    if (options.hdrMode) this.currentHdrMode = options.hdrMode;
  }

  onEvent(listener: (ev: PlaybackEngineEvent) => void): () => void {
    this.eventListeners.add(listener);
    return () => this.eventListeners.delete(listener);
  }

  private emit(ev: PlaybackEngineEvent): void {
    for (const cb of this.eventListeners) cb(ev);
  }

  getState(): EngineStateSnapshot {
    return {
      ...this.state,
      audioTracks: [...this.state.audioTracks],
      subtitleTracks: [...this.state.subtitleTracks],
      stats: { ...this.state.stats },
    };
  }

  async initialize(opts?: {
    hwdec?: HardwareDecodingMode;
    hdrMode?: HdrOutputMode;
    showWindow?: boolean;
  }): Promise<void> {
    if (opts?.hwdec) this.currentHwdec = opts.hwdec;
    if (opts?.hdrMode) this.currentHdrMode = opts.hdrMode;

    if (this.ipc?.isConnected() && this.child && this.child.exitCode === null) {
      return;
    }
    if (this.initializingPromise) {
      return this.initializingPromise;
    }

    this.initializingPromise = this.spawnAndConnect(opts?.showWindow ?? true).finally(() => {
      this.initializingPromise = null;
    });
    return this.initializingPromise;
  }

  private async spawnAndConnect(showWindow: boolean): Promise<void> {
    this.shuttingDown = false;
    const pipePath = buildMpvPipePath(this.options.pipePrefix);
    this.pipePath = pipePath;

    const args = buildMpvLaunchArgs({
      pipePath,
      hwdec: this.currentHwdec,
      hdrMode: this.currentHdrMode,
      showWindow,
    });

    const child = spawn(this.options.mpvPath, args, {
      windowsHide: !showWindow,
      stdio: ['ignore', 'ignore', 'pipe'],
    });
    this.child = child;

    let spawnError: Error | null = null;
    child.once('error', (err) => {
      spawnError = err;
    });

    child.once('exit', (code, signal) => {
      if (this.child !== child) return;
      this.child = null;
      this.ipc?.destroy();
      this.ipc = null;
      this.rejectLoadWaiters(new Error(`mpv exited (${code ?? signal ?? 'unknown'}).`));

      if (!this.shuttingDown) {
        this.state.loaded = false;
        this.state.paused = true;
        this.emit({
          type: 'crashed',
          message: `Native mpv player exited unexpectedly (code=${code ?? 'null'}, signal=${signal ?? 'none'}).`,
        });
      }
    });

    const ipc = new MpvIpcClient();
    this.ipc = ipc;

    ipc.onEvent((msg) => this.handleMpvEvent(msg));
    ipc.onClose(() => {
      this.rejectLoadWaiters(new Error('mpv IPC disconnected.'));
    });

    await ipc.connect(pipePath, { startupTimeoutMs: 9000, retryDelayMs: 120 });
    if (spawnError) {
      throw spawnError;
    }

    // Register observed mpv properties (matching documented property names)
    await Promise.all([
      ipc.observeProperty(1, 'time-pos'),
      ipc.observeProperty(2, 'duration'),
      ipc.observeProperty(3, 'pause'),
      ipc.observeProperty(4, 'seeking'),
      ipc.observeProperty(5, 'eof-reached'),
      ipc.observeProperty(6, 'paused-for-cache'),
      ipc.observeProperty(7, 'speed'),
      ipc.observeProperty(8, 'volume'),
      ipc.observeProperty(9, 'mute'),
      ipc.observeProperty(10, 'track-list'),
      ipc.observeProperty(11, 'video-params'),
      ipc.observeProperty(12, 'hwdec-current'),
      ipc.observeProperty(13, 'drop-frame-count'),
      ipc.observeProperty(14, 'estimated-vf-fps'),
      ipc.observeProperty(15, 'audio-delay'),
      ipc.observeProperty(16, 'sub-delay'),
      ipc.observeProperty(17, 'sub-visibility'),
    ]);

    await ipc.setProperty('pause', true);
    await ipc.setProperty('volume', Math.round(this.state.volume * 100));
    await ipc.setProperty('mute', this.state.muted);
  }

  private rejectLoadWaiters(err: Error): void {
    const waiters = this.pendingLoadWaiters.splice(0);
    for (const w of waiters) {
      clearTimeout(w.timer);
      w.reject(err);
    }
  }

  private resolveLoadWaiters(): void {
    const waiters = this.pendingLoadWaiters.splice(0);
    for (const w of waiters) {
      clearTimeout(w.timer);
      w.resolve();
    }
  }

  private handleMpvEvent(msg: MpvIpcEventMessage): void {
    const nowPerf = performance.now();
    this.state.lastUpdatedAtPerfMs = nowPerf;

    if (msg.event === 'file-loaded') {
      this.state.loaded = true;
      this.state.ended = false;
      this.state.readyState = 4;
      this.resolveLoadWaiters();
      if (this.state.metadata) {
        this.emit({ type: 'file_loaded', metadata: this.state.metadata });
      }
      this.emit({ type: 'playback_initialized', durationSec: this.state.durationSec });
      return;
    }

    if (msg.event === 'playback-restart') {
      this.state.seeking = false;
      this.emit({ type: 'playback_restart' });
      this.emit({ type: 'first_frame' });
      if (!this.state.paused) {
        this.emit({ type: 'playing' });
      }
      return;
    }

    if (msg.event === 'seek') {
      this.state.seeking = true;
      this.emit({ type: 'seeking' });
      return;
    }

    if (msg.event === 'end-file') {
      if (msg.reason === 'error') {
        const message = `Native mpv playback error: ${msg.file_error || 'unable to decode media'}`;
        this.rejectLoadWaiters(new Error(message));
        this.emit({ type: 'error', code: 'MEDIA_VIDEO_DECODE_FAILED', message });
      } else if (msg.reason === 'eof') {
        this.state.ended = true;
        this.state.paused = true;
        this.emit({ type: 'ended' });
      }
      return;
    }

    if (msg.event !== 'property-change' || !msg.name) return;

    const val = msg.data;
    switch (msg.name) {
      case 'time-pos':
        if (typeof val === 'number' && Number.isFinite(val)) {
          this.state.currentTimeSec = Math.max(0, val);
          this.emit({
            type: 'time_update',
            currentTimeSec: this.state.currentTimeSec,
            durationSec: this.state.durationSec,
          });
        }
        break;
      case 'duration':
        if (typeof val === 'number' && Number.isFinite(val)) {
          this.state.durationSec = Math.max(0, val);
          if (this.state.metadata) {
            this.state.metadata = { ...this.state.metadata, duration: this.state.durationSec };
          }
        }
        break;
      case 'pause':
        if (typeof val === 'boolean') {
          this.state.paused = val;
          this.emit({ type: val ? 'pause' : 'play' });
        }
        break;
      case 'seeking':
        if (typeof val === 'boolean') {
          this.state.seeking = val;
          if (!val) {
            this.emit({ type: 'seeked', positionSec: this.state.currentTimeSec });
          }
        }
        break;
      case 'eof-reached':
        if (typeof val === 'boolean') {
          this.state.ended = val;
        }
        break;
      case 'paused-for-cache':
        if (typeof val === 'boolean') {
          this.state.buffering = val;
          this.state.stats.pausedForCache = val;
          if (val && this.bufferingStartedAtMs === null) {
            this.bufferingStartedAtMs = Date.now();
          } else if (!val && this.bufferingStartedAtMs !== null) {
            this.state.stats.bufferingMs += Date.now() - this.bufferingStartedAtMs;
            this.bufferingStartedAtMs = null;
          }
          this.emit({ type: 'buffering', isBuffering: val });
        }
        break;
      case 'speed':
        if (typeof val === 'number' && Number.isFinite(val)) {
          this.state.playbackRate = val;
        }
        break;
      case 'volume':
        if (typeof val === 'number' && Number.isFinite(val)) {
          this.state.volume = Math.max(0, Math.min(1, val / 100));
        }
        break;
      case 'mute':
        if (typeof val === 'boolean') {
          this.state.muted = val;
        }
        break;
      case 'audio-delay':
        if (typeof val === 'number' && Number.isFinite(val)) {
          this.state.audioDelaySec = val;
        }
        break;
      case 'sub-delay':
        if (typeof val === 'number' && Number.isFinite(val)) {
          this.state.subtitleDelaySec = val;
        }
        break;
      case 'sub-visibility':
        if (typeof val === 'boolean') {
          this.state.subtitleVisible = val;
        }
        break;
      case 'hwdec-current':
        this.state.stats.activeDecoder =
          typeof val === 'string' && val ? `mpv (${val})` : 'mpv (software)';
        if (this.state.metadata) {
          this.state.metadata = {
            ...this.state.metadata,
            activeDecoder: this.state.stats.activeDecoder,
          };
        }
        break;
      case 'drop-frame-count':
        if (typeof val === 'number' && Number.isFinite(val)) {
          this.state.stats.droppedFrames = val;
        }
        break;
      case 'estimated-vf-fps':
        if (typeof val === 'number' && Number.isFinite(val)) {
          this.state.stats.estimatedFps = Number(val.toFixed(2));
        }
        break;
      case 'video-params':
        if (val && typeof val === 'object') {
          const vp = val as MpvVideoParams;
          if (this.state.metadata && vp.w && vp.h) {
            this.state.metadata = {
              ...this.state.metadata,
              width: vp.w,
              height: vp.h,
            };
          }
        }
        break;
      case 'track-list':
        if (Array.isArray(val)) {
          this.applyTrackList(val as MpvRawTrack[]);
        }
        break;
      default:
        break;
    }
  }

  private applyTrackList(tracks: MpvRawTrack[]): void {
    const audioTracks: NormalizedAudioTrack[] = [];
    const subtitleTracks: NormalizedSubtitleTrack[] = [];

    let aIdx = 0;
    let sIdx = 0;
    for (const tr of tracks) {
      if (tr.type === 'audio') {
        audioTracks.push({
          index: tr.id,
          codec: tr.codec || 'Unknown',
          language: tr.lang || 'und',
          label: tr.title || `Track ${aIdx + 1}`,
          channels: tr['demux-channel-count'],
          decodable: true,
          selected: Boolean(tr.selected),
          defaultTrack: Boolean(tr.default),
        });
        aIdx += 1;
      } else if (tr.type === 'sub') {
        subtitleTracks.push({
          index: tr.id,
          codec: tr.codec || 'Subtitle',
          language: tr.lang || 'und',
          label: tr.title || `Subtitle ${sIdx + 1}`,
          selected: Boolean(tr.selected),
          external: Boolean(tr.external),
          defaultTrack: Boolean(tr.default),
        });
        sIdx += 1;
      }
    }

    this.state.audioTracks = audioTracks;
    this.state.subtitleTracks = subtitleTracks;
    this.emit({ type: 'tracks_changed', audioTracks, subtitleTracks });
  }

  async loadFile(params: {
    filePath: string;
    initialMetadata: LocalMediaMetadata;
    mediaGeneration: number;
    hwdec?: HardwareDecodingMode;
    hdrMode?: HdrOutputMode;
    showWindow?: boolean;
  }): Promise<LocalMediaMetadata> {
    this.loadedFileGeneration = params.mediaGeneration;
    await this.initialize({
      hwdec: params.hwdec,
      hdrMode: params.hdrMode,
      showWindow: params.showWindow,
    });
    if (!this.ipc) {
      throw new Error('mpv IPC unavailable.');
    }

    if (params.hwdec) {
      this.currentHwdec = params.hwdec;
      await this.ipc.setProperty('hwdec', params.hwdec).catch(() => undefined);
    }

    this.state.loaded = false;
    this.state.paused = true;
    this.state.ended = false;
    this.state.currentTimeSec = 0;
    this.state.metadata = {
      ...params.initialMetadata,
      activeEngine: 'native_mpv',
      codecCompatible: true,
      videoDecodable: true,
      probeStatus: 'ready',
    };

    const loadDone = new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pendingLoadWaiters = this.pendingLoadWaiters.filter((w) => w.timer !== timer);
        reject(new Error('Timed out waiting for mpv to load movie file.'));
      }, 15_000);
      this.pendingLoadWaiters.push({ resolve, reject, timer });
    });

    await this.ipc.setProperty('pause', true);
    await this.ipc.command(['loadfile', params.filePath, 'replace']);
    await loadDone;

    if (params.mediaGeneration !== this.loadedFileGeneration) {
      throw new Error('File load superseded by newer media generation.');
    }

    // Read fresh duration / track list immediately after file-loaded
    const [dur, trackList, hwdecCur] = await Promise.all([
      this.ipc.getProperty('duration').catch(() => null),
      this.ipc.getProperty('track-list').catch(() => null),
      this.ipc.getProperty('hwdec-current').catch(() => null),
    ]);

    if (typeof dur === 'number' && Number.isFinite(dur) && dur > 0) {
      this.state.durationSec = dur;
    }
    if (Array.isArray(trackList)) {
      this.applyTrackList(trackList as MpvRawTrack[]);
    }
    const activeDecoder =
      typeof hwdecCur === 'string' && hwdecCur ? `mpv (${hwdecCur})` : 'mpv (software)';
    this.state.stats.activeDecoder = activeDecoder;

    const finalMeta: LocalMediaMetadata = {
      ...this.state.metadata,
      duration: this.state.durationSec || params.initialMetadata.duration,
      activeEngine: 'native_mpv',
      activeDecoder,
      audioTracks: this.state.audioTracks,
      subtitleTracks: this.state.subtitleTracks,
      codecCompatible: true,
      videoDecodable: true,
      audioDecodable: this.state.audioTracks.length > 0 ? true : 'unknown',
      probeStatus: 'ready',
    };
    this.state.metadata = finalMeta;
    return finalMeta;
  }

  async play(): Promise<void> {
    if (!this.ipc) return;
    await this.ipc.setProperty('pause', false);
    this.state.paused = false;
  }

  async pause(): Promise<void> {
    if (!this.ipc) return;
    await this.ipc.setProperty('pause', true);
    this.state.paused = true;
  }

  async seek(positionSec: number): Promise<void> {
    if (!this.ipc) return;
    const clamped = Math.max(0, positionSec);
    await this.ipc.command(['seek', clamped, 'absolute']);
    this.state.currentTimeSec = clamped;
  }

  async setPlaybackRate(rate: number): Promise<void> {
    if (!this.ipc) return;
    const clamped = Math.max(0.25, Math.min(4, rate));
    await this.ipc.setProperty('speed', clamped);
    this.state.playbackRate = clamped;
  }

  async setVolume(volume01: number): Promise<void> {
    const clamped = Math.max(0, Math.min(1, volume01));
    this.state.volume = clamped;
    if (this.ipc) {
      await this.ipc.setProperty('volume', Math.round(clamped * 100));
    }
  }

  async setMuted(muted: boolean): Promise<void> {
    this.state.muted = muted;
    if (this.ipc) {
      await this.ipc.setProperty('mute', muted);
    }
  }

  async selectAudioTrack(trackId: number): Promise<void> {
    if (!this.ipc) return;
    await this.ipc.setProperty('aid', trackId);
  }

  async selectSubtitleTrack(trackId: number | null): Promise<void> {
    if (!this.ipc) return;
    if (trackId === null) {
      await this.ipc.setProperty('sid', 'no');
    } else {
      await this.ipc.setProperty('sid', trackId);
    }
  }

  async addExternalSubtitle(filePath: string): Promise<void> {
    if (!this.ipc) return;
    await this.ipc.command(['sub-add', filePath, 'select']);
  }

  async setAudioDelay(delaySec: number): Promise<void> {
    if (!this.ipc) return;
    await this.ipc.setProperty('audio-delay', delaySec);
  }

  async setSubtitleDelay(delaySec: number): Promise<void> {
    if (!this.ipc) return;
    await this.ipc.setProperty('sub-delay', delaySec);
  }

  async setSubtitleVisible(visible: boolean): Promise<void> {
    if (!this.ipc) return;
    await this.ipc.setProperty('sub-visibility', visible);
  }

  async destroy(): Promise<void> {
    this.shuttingDown = true;
    this.rejectLoadWaiters(new Error('Native mpv engine destroyed.'));

    if (this.ipc?.isConnected()) {
      await this.ipc.command(['quit'], 1200).catch(() => undefined);
    }
    this.ipc?.destroy();
    this.ipc = null;

    const child = this.child;
    this.child = null;
    if (child && child.exitCode === null) {
      await new Promise<void>((resolve) => {
        const timer = setTimeout(() => {
          try {
            child.kill('SIGKILL');
          } catch {
            // Ignore
          }
          resolve();
        }, 1200);
        child.once('exit', () => {
          clearTimeout(timer);
          resolve();
        });
        try {
          child.kill();
        } catch {
          clearTimeout(timer);
          resolve();
        }
      });
    }

    this.state.loaded = false;
    this.state.paused = true;
    this.pipePath = null;
  }

  getPipePath(): string | null {
    return this.pipePath;
  }
}
