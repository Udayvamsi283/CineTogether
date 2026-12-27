import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  LocalMediaError,
  captureLocalVideoElementStream,
  probeLocalMediaFile,
} from '@/lib/media/localMediaLoader';

class FakeVideoElement {
  preload = 'auto';
  muted = false;
  playsInline = true;
  src = '';
  duration = 0;
  currentTime = 0;
  playbackRate = 1;
  paused = true;
  seeking = false;
  buffered = { length: 0, start: () => 0, end: () => 0 };
  videoWidth = 0;
  videoHeight = 0;
  readyState = 0;
  networkState = 1;
  error: MediaError | null = null;
  style = { cssText: '' };
  private listeners = new Map<string, Set<EventListener>>();

  addEventListener(type: string, cb: EventListener) {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type)!.add(cb);
  }

  removeEventListener(type: string, cb: EventListener) {
    this.listeners.get(type)?.delete(cb);
  }

  emit(type: string) {
    for (const cb of [...(this.listeners.get(type) ?? [])]) {
      cb(new Event(type));
    }
  }

  getAttribute(name: string) {
    return name === 'src' && this.src ? this.src : null;
  }

  removeAttribute(name: string) {
    if (name === 'src') this.src = '';
  }

  load() {}

  async play() {
    this.emit('playing');
  }

  pause() {}
  remove() {}
  canPlayType() {
    return '';
  }
}

function setupFakeDocument(videoInstance: FakeVideoElement) {
  vi.stubGlobal('document', {
    body: {
      appendChild: vi.fn(),
    },
    createElement: vi.fn((tag: string) => {
      if (tag === 'video') return videoInstance;
      return {};
    }),
  });
}

describe('localMediaLoader (Shared Mode A & Mode B Probing)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('does NOT reject when loadedmetadata fires with videoWidth=0 before loadeddata/canplay populates dimensions', async () => {
    const fakeVideo = new FakeVideoElement();
    setupFakeDocument(fakeVideo);

    const file = new File([new Uint8Array(64)], 'delayed-frame.mkv', { type: '' });
    const stages: string[] = [];

    const probePromise = probeLocalMediaFile({
      file,
      objectUrl: 'blob:test-delayed',
      targetVideoElement: fakeVideo as unknown as HTMLVideoElement,
      onProgress: (stage) => stages.push(stage),
    });

    // Wait for inspectMediaFileInWorker + initial microtasks
    await new Promise((r) => setTimeout(r, 20));

    // Step 1: loadedmetadata fires with duration ONLY (videoWidth still 0)
    fakeVideo.duration = 120;
    fakeVideo.readyState = 1;
    fakeVideo.videoWidth = 0;
    fakeVideo.videoHeight = 0;
    fakeVideo.emit('loadedmetadata');

    // Step 2: 20ms later, decoder populates dimensions and emits loadeddata
    await new Promise((r) => setTimeout(r, 20));
    fakeVideo.videoWidth = 1920;
    fakeVideo.videoHeight = 1080;
    fakeVideo.readyState = 3;
    fakeVideo.emit('loadeddata');

    const result = await probePromise;
    expect(result.status).toBe('ready');
    expect(result.width).toBe(1920);
    expect(result.height).toBe(1080);
    expect(result.duration).toBe(120);
    expect(stages).toEqual(['reading_metadata', 'testing_playback']);
  });

  it('returns MEDIA_METADATA_TIMEOUT when metadata never arrives instead of claiming unsupported codec', async () => {
    const fakeVideo = new FakeVideoElement();
    setupFakeDocument(fakeVideo);

    const file = new File([new Uint8Array(64)], 'slow-disk.mp4', { type: 'video/mp4' });

    await expect(
      probeLocalMediaFile({
        file,
        objectUrl: 'blob:timeout',
        targetVideoElement: fakeVideo as unknown as HTMLVideoElement,
        metadataTimeoutMs: 60,
        firstFrameTimeoutMs: 60,
      }),
    ).rejects.toMatchObject({
      code: 'MEDIA_METADATA_TIMEOUT',
      metadata: {
        probeStatus: 'timeout',
        codecCompatible: false,
      },
    });
  });

  it('supports immediate cancellation and never emits stale completions after abort', async () => {
    const fakeVideo = new FakeVideoElement();
    setupFakeDocument(fakeVideo);

    const ctrl = new AbortController();
    const file = new File([new Uint8Array(64)], 'replaced.mp4', { type: 'video/mp4' });

    const promise = probeLocalMediaFile({
      file,
      objectUrl: 'blob:cancel',
      targetVideoElement: fakeVideo as unknown as HTMLVideoElement,
      signal: ctrl.signal,
    });

    await new Promise((r) => setTimeout(r, 15));
    ctrl.abort();

    await expect(promise).rejects.toMatchObject({
      code: 'MEDIA_PROBE_CANCELLED',
    });

    // Even if late browser events fire afterwards, nothing throws
    fakeVideo.videoWidth = 1280;
    fakeVideo.videoHeight = 720;
    fakeVideo.readyState = 4;
    fakeVideo.emit('canplay');
  });

  it('classifies valid video with unsupported AC-3 audio as partial rather than missing video track', async () => {
    // Minimal MKV header containing AVC + A_AC3
    const enc = new TextEncoder();
    const vint = (len: number) => new Uint8Array([0x80 | len]);
    const mk = (id: number[], payload: Uint8Array) => {
      const s = vint(payload.length);
      const out = new Uint8Array(id.length + s.length + payload.length);
      out.set(id, 0);
      out.set(s, id.length);
      out.set(payload, id.length + s.length);
      return out;
    };
    const join = (...parts: Uint8Array[]) => {
      const total = parts.reduce((a, b) => a + b.length, 0);
      const out = new Uint8Array(total);
      let off = 0;
      for (const p of parts) {
        out.set(p, off);
        off += p.length;
      }
      return out;
    };

    const ebml = mk([0x1a, 0x45, 0xdf, 0xa3], mk([0x42, 0x82], enc.encode('matroska')));
    const vTrack = mk(
      [0xae],
      join(mk([0x83], new Uint8Array([1])), mk([0x86], enc.encode('V_MPEG4/ISO/AVC'))),
    );
    const aTrack = mk(
      [0xae],
      join(mk([0x83], new Uint8Array([2])), mk([0x86], enc.encode('A_AC3'))),
    );
    const seg = mk([0x18, 0x53, 0x80, 0x67], mk([0x16, 0x54, 0xae, 0x6b], join(vTrack, aTrack)));

    const fakeVideo = new FakeVideoElement();
    setupFakeDocument(fakeVideo);

    const file = new File([join(ebml, seg)], 'dolby-audio.mkv', { type: '' });
    const promise = probeLocalMediaFile({
      file,
      objectUrl: 'blob:dolby-audio',
      targetVideoElement: fakeVideo as unknown as HTMLVideoElement,
    });

    await new Promise((r) => setTimeout(r, 25));
    fakeVideo.duration = 90;
    fakeVideo.videoWidth = 1920;
    fakeVideo.videoHeight = 1080;
    fakeVideo.readyState = 4;
    fakeVideo.emit('canplay');

    const res = await promise;
    expect(res.status).toBe('partial');
    expect(res.videoDecodable).toBe(true);
    expect(res.audioDecodable).toBe(false);
    expect(res.errorCode).toBe('MEDIA_AUDIO_DECODE_FAILED');
    expect(res.metadata.codecCompatible).toBe(true);
  });

  it('captures Mode B video tracks across delayed addtrack and handles unsupported captureStream()', async () => {
    const noCapEl = new FakeVideoElement() as unknown as HTMLVideoElement;
    await expect(
      captureLocalVideoElementStream({
        videoElement: noCapEl,
        inspected: { container: 'mp4', mimeHint: 'video/mp4', audioTracks: [], subtitleTracks: [], warnings: [] },
      }),
    ).rejects.toMatchObject({
      code: 'MEDIA_CAPTURE_UNSUPPORTED',
    });

    // Delayed video track arrival via addtrack
    const trackListeners = new Set<(ev: { track: MediaStreamTrack }) => void>();
    const liveTrack = { kind: 'video', readyState: 'live' } as MediaStreamTrack;
    let currentTracks: MediaStreamTrack[] = [];

    const fakeStream = {
      getVideoTracks: () => currentTracks,
      getAudioTracks: () => [],
      addEventListener: (_t: string, cb: (ev: { track: MediaStreamTrack }) => void) => {
        trackListeners.add(cb);
      },
      removeEventListener: (_t: string, cb: (ev: { track: MediaStreamTrack }) => void) => {
        trackListeners.delete(cb);
      },
    } as unknown as MediaStream;

    const capEl = Object.assign(new FakeVideoElement(), {
      captureStream: () => fakeStream,
    }) as unknown as HTMLVideoElement;

    const capPromise = captureLocalVideoElementStream({
      videoElement: capEl,
      inspected: {
        container: 'matroska',
        mimeHint: 'video/x-matroska',
        audioTracks: [{ index: 0, codec: 'AC-3 (Dolby Digital)' }],
        subtitleTracks: [],
        warnings: [],
      },
      trackTimeoutMs: 500,
    });

    setTimeout(() => {
      currentTracks = [liveTrack];
      for (const cb of trackListeners) cb({ track: liveTrack });
    }, 25);

    const captured = await capPromise;
    expect(captured.videoTrack).toBe(liveTrack);
    expect(captured.audioWarning).toContain('AC-3');
  });

  it('throws MEDIA_AUTOPLAY_BLOCKED when play() rejects before capture produces tracks', async () => {
    const emptyStream = {
      getVideoTracks: () => [],
      getAudioTracks: () => [],
      addEventListener: () => {},
      removeEventListener: () => {},
    } as unknown as MediaStream;

    const blockedEl = Object.assign(new FakeVideoElement(), {
      play: () => Promise.reject(new DOMException('Autoplay prevented', 'NotAllowedError')),
      captureStream: () => emptyStream,
    }) as unknown as HTMLVideoElement;

    await expect(
      captureLocalVideoElementStream({
        videoElement: blockedEl,
        inspected: { container: 'mp4', mimeHint: 'video/mp4', audioTracks: [], subtitleTracks: [], warnings: [] },
        trackTimeoutMs: 30,
      }),
    ).rejects.toBeInstanceOf(LocalMediaError);
  });
});
