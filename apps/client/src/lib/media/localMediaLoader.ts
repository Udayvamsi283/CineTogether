import type {
  LocalMediaMetadata,
  MediaErrorCode,
  MediaProbeStatus,
} from '@cinetogether/shared';
import { playbackDiagnostics } from '@/lib/diagnostics/playbackDiagnostics';
import { assessAdvisoryStreamCapabilities } from './capability';
import { inspectMediaFileInWorker, type InspectedMediaInfo } from './mediaInspector';

export class LocalMediaError extends Error {
  constructor(
    public readonly code: MediaErrorCode,
    message: string,
    public readonly metadata?: LocalMediaMetadata,
  ) {
    super(message);
    this.name = 'LocalMediaError';
  }
}

export interface LocalMediaProbeResult {
  status: MediaProbeStatus;
  container?: string;
  duration: number;
  width: number;
  height: number;
  videoCodec?: string;
  videoProfile?: string;
  bitDepth?: number;
  chromaFormat?: string;
  frameRate?: number;
  hdrFormat?: string;
  audioCodec?: string;
  videoDecodable: boolean | 'unknown';
  audioDecodable: boolean | 'unknown';
  errorCode?: MediaErrorCode;
  errorMessage?: string;
  warnings: string[];
  probeDurationMs: number;
  metadata: LocalMediaMetadata;
  inspected: InspectedMediaInfo;
}

export interface ProbeLocalMediaOptions {
  file: File;
  objectUrl: string;
  targetVideoElement?: HTMLVideoElement | null;
  signal?: AbortSignal;
  metadataTimeoutMs?: number;
  firstFrameTimeoutMs?: number;
  mediaGeneration?: number | null;
  onProgress?: (
    stage: 'reading_metadata' | 'testing_playback',
    metadata: LocalMediaMetadata,
  ) => void;
}

interface ExperimentalAudioTrackList {
  length: number;
  [index: number]: { enabled: boolean; language: string; label: string };
}

function buildMetadataFromParts(params: {
  file: File;
  inspected: InspectedMediaInfo;
  duration: number;
  width: number;
  height: number;
  probeStatus: MediaProbeStatus;
  videoDecodable: boolean | 'unknown';
  audioDecodable: boolean | 'unknown';
  warnings: string[];
  errorCode?: MediaErrorCode;
}): LocalMediaMetadata {
  const { file, inspected } = params;
  const resolvedDuration =
    params.duration > 0
      ? params.duration
      : inspected.durationSec && Number.isFinite(inspected.durationSec)
        ? inspected.durationSec
        : 0;
  const resolvedWidth = params.width > 0 ? params.width : (inspected.width ?? 0);
  const resolvedHeight = params.height > 0 ? params.height : (inspected.height ?? 0);

  return {
    fileName: file.name,
    fileSize: file.size,
    mimeType: file.type || inspected.mimeHint || 'application/octet-stream',
    duration: resolvedDuration,
    width: resolvedWidth,
    height: resolvedHeight,
    codecCompatible:
      params.videoDecodable === true && params.probeStatus !== 'unsupported' && params.probeStatus !== 'error',
    compatibilityNote: params.warnings[0],
    container: inspected.container,
    videoCodec: inspected.videoCodec,
    videoProfile: inspected.videoProfile,
    bitDepth: inspected.bitDepth,
    chromaFormat: inspected.chromaFormat,
    frameRate: inspected.frameRate,
    hdrFormat: inspected.hdrFormat,
    audioCodec: inspected.audioCodec,
    audioTracks: inspected.audioTracks,
    subtitleTracks: inspected.subtitleTracks,
    videoDecodable: params.videoDecodable,
    audioDecodable: params.audioDecodable,
    probeStatus: params.probeStatus,
    errorCode: params.errorCode,
  };
}

function classifyFailure(params: {
  inspected: InspectedMediaInfo;
  mediaError: MediaError | null;
  advisory: { videoAdvisory: boolean | 'unknown'; audioAdvisory: boolean | 'unknown' };
  hadMetadata: boolean;
  timedOut: boolean;
}): { code: MediaErrorCode; status: MediaProbeStatus; message: string } {
  const { inspected, mediaError, advisory, hadMetadata, timedOut } = params;

  if (timedOut && !hadMetadata) {
    return {
      code: 'MEDIA_METADATA_TIMEOUT',
      status: 'timeout',
      message:
        'Timed out reading movie metadata. The file may be on a slow drive or use an unreadable header. Retry probing or test Native Playback.',
    };
  }

  // Container explicitly known to be unsupported in browsers
  if (
    inspected.container === 'avi' ||
    inspected.container === 'flv' ||
    inspected.container === 'mpegts'
  ) {
    return {
      code: 'MEDIA_CONTAINER_UNSUPPORTED',
      status: 'unsupported',
      message: `The ${inspected.container.toUpperCase()} container is not natively supported by your browser. Convert or remux to MP4 (H.264 + AAC) or share via Screen Share.`,
    };
  }

  // Container parsed and contains NO video track (e.g. audio-only file)
  if (
    inspected.container !== 'unknown' &&
    !inspected.rawVideoCodecId &&
    inspected.audioTracks.length > 0
  ) {
    return {
      code: 'MEDIA_VIDEO_DECODE_FAILED',
      status: 'unsupported',
      message: 'This file contains audio only — no video stream was found in the container.',
    };
  }

  // Container parsed and explicitly identified a video codec
  const codecDesc = [
    inspected.videoCodec,
    inspected.videoProfile,
    inspected.bitDepth ? `${inspected.bitDepth}-bit` : undefined,
  ]
    .filter(Boolean)
    .join(' ');

  if (timedOut && hadMetadata) {
    if (advisory.videoAdvisory === false && codecDesc) {
      return {
        code: 'MEDIA_VIDEO_DECODE_FAILED',
        status: 'unsupported',
        message: `Browser could not decode ${codecDesc} frames after loading metadata.`,
      };
    }
    return {
      code: 'MEDIA_METADATA_TIMEOUT',
      status: 'timeout',
      message:
        'Loaded duration/headers, but timed out waiting for the first decoded video frame. Retry Probe or try Native Playback Test.',
    };
  }

  if (mediaError?.code === 3 || advisory.videoAdvisory === false) {
    return {
      code: 'MEDIA_VIDEO_DECODE_FAILED',
      status: 'unsupported',
      message: codecDesc
        ? `Browser could not decode the ${codecDesc} video stream${
            inspected.container !== 'unknown' ? ` in this ${inspected.container.toUpperCase()} file` : ''
          }. Try Edge, convert locally to MP4 (8-bit H.264 + AAC), or use Screen Sharing.`
        : 'Browser media decoder failed while decoding this video stream.',
    };
  }

  if (mediaError?.code === 4) {
    return {
      code: 'MEDIA_SOURCE_UNSUPPORTED',
      status: 'unsupported',
      message: codecDesc
        ? `This browser cannot open this ${inspected.container.toUpperCase()} (${codecDesc}) source. Try Microsoft Edge, convert to MP4 (H.264 + AAC), or use Screen Sharing.`
        : 'Browser reported MEDIA_ERR_SRC_NOT_SUPPORTED for this file.',
    };
  }

  return {
    code: 'MEDIA_VIDEO_DECODE_FAILED',
    status: 'error',
    message: codecDesc
      ? `No decoded video frames arrived for ${codecDesc}. Check the Compatibility Assistant for conversion or Screen Share options.`
      : 'Could not decode a video stream from this file.',
  };
}

/**
 * Shared local media-loading and probing engine used by BOTH Mode A and Mode B.
 * Registers events before setting src, waits cleanly across loadedmetadata -> first frame,
 * supports generation/AbortSignal cancellation, and never reads the full movie into memory.
 */
export async function probeLocalMediaFile(
  options: ProbeLocalMediaOptions,
): Promise<LocalMediaProbeResult> {
  const {
    file,
    objectUrl,
    targetVideoElement,
    signal,
    metadataTimeoutMs = 18_000,
    firstFrameTimeoutMs = 12_000,
    mediaGeneration = null,
  } = options;

  const startedAt = performance.now();

  if (signal?.aborted) {
    throw new LocalMediaError('MEDIA_PROBE_CANCELLED', 'Media probe cancelled.');
  }

  // Stage 1: Inspect container & stream headers via bounded file slices in Web Worker
  const inspected = await inspectMediaFileInWorker(file);
  if (signal?.aborted) {
    throw new LocalMediaError('MEDIA_PROBE_CANCELLED', 'Media probe cancelled.');
  }

  const advisory = await assessAdvisoryStreamCapabilities(inspected);
  if (signal?.aborted) {
    throw new LocalMediaError('MEDIA_PROBE_CANCELLED', 'Media probe cancelled.');
  }

  const initialMeta = buildMetadataFromParts({
    file,
    inspected,
    duration: inspected.durationSec ?? 0,
    width: inspected.width ?? 0,
    height: inspected.height ?? 0,
    probeStatus: 'reading_metadata',
    videoDecodable: 'unknown',
    audioDecodable: advisory.audioAdvisory,
    warnings: advisory.notes,
  });

  options.onProgress?.('reading_metadata', initialMeta);

  // Create a DOM-attached offscreen video if no target element was passed
  let ownedTempVideo: HTMLVideoElement | null = null;
  let video: HTMLVideoElement;
  if (targetVideoElement) {
    video = targetVideoElement;
  } else {
    ownedTempVideo = document.createElement('video');
    ownedTempVideo.preload = 'auto';
    ownedTempVideo.muted = true;
    ownedTempVideo.playsInline = true;
    ownedTempVideo.style.cssText =
      'position:fixed;width:1px;height:1px;opacity:0;pointer-events:none;left:-9999px;top:-9999px;';
    document.body?.appendChild(ownedTempVideo);
    video = ownedTempVideo;
  }

  playbackDiagnostics.record({
    event: 'probe_start',
    video,
    mediaGeneration,
    reason: `Probing ${inspected.container} (${inspected.videoCodec ?? 'unknown video'} / ${inspected.audioCodec ?? 'unknown audio'})`,
  });

  return new Promise<LocalMediaProbeResult>((resolve, reject) => {
    let settled = false;
    let sawMetadata = false;
    let sawFrame = false;
    let metaTimer: ReturnType<typeof setTimeout> | null = null;
    let frameTimer: ReturnType<typeof setTimeout> | null = null;
    let kickPlayAttempted = false;

    const cleanup = () => {
      if (metaTimer !== null) globalThis.clearTimeout(metaTimer);
      if (frameTimer !== null) globalThis.clearTimeout(frameTimer);
      video.removeEventListener('loadedmetadata', onLoadedMetadata);
      video.removeEventListener('loadeddata', onLoadedData);
      video.removeEventListener('canplay', onCanPlay);
      video.removeEventListener('resize', onResize);
      video.removeEventListener('playing', onPlaying);
      video.removeEventListener('error', onError);
      video.removeEventListener('abort', onAbort);
      signal?.removeEventListener('abort', onSignalAbort);

      if (ownedTempVideo) {
        try {
          ownedTempVideo.pause();
          ownedTempVideo.removeAttribute('src');
          ownedTempVideo.load();
          ownedTempVideo.remove();
        } catch {
          // Ignore DOM cleanup edge cases
        }
      }
    };

    const failWith = (
      code: MediaErrorCode,
      status: MediaProbeStatus,
      message: string,
      mediaErr: MediaError | null,
    ) => {
      if (settled) return;
      settled = true;
      const elapsedMs = Math.round(performance.now() - startedAt);
      const duration =
        Number.isFinite(video.duration) && video.duration > 0
          ? video.duration
          : (inspected.durationSec ?? 0);
      const warnings = [...advisory.notes];
      if (mediaErr?.message && !warnings.includes(mediaErr.message)) {
        warnings.push(`Decoder: ${mediaErr.message}`);
      }

      const meta = buildMetadataFromParts({
        file,
        inspected,
        duration,
        width: video.videoWidth || 0,
        height: video.videoHeight || 0,
        probeStatus: status,
        videoDecodable: code === 'MEDIA_METADATA_TIMEOUT' ? 'unknown' : false,
        audioDecodable: advisory.audioAdvisory,
        warnings,
        errorCode: code,
      });

      playbackDiagnostics.record({
        event: 'probe_error',
        video,
        mediaGeneration,
        reason: `${code} in ${elapsedMs}ms: ${message}`,
      });

      cleanup();
      reject(new LocalMediaError(code, message, meta));
    };

    const succeed = () => {
      if (settled) return;
      settled = true;
      const elapsedMs = Math.round(performance.now() - startedAt);
      const duration =
        Number.isFinite(video.duration) && video.duration > 0
          ? video.duration
          : (inspected.durationSec ?? 0);
      const width = video.videoWidth || inspected.width || 0;
      const height = video.videoHeight || inspected.height || 0;

      // Check runtime AudioTrackList if supported by browser
      const domAudioTracks = (
        video as HTMLVideoElement & { audioTracks?: ExperimentalAudioTrackList }
      ).audioTracks;
      let audioDecodable: boolean | 'unknown' = advisory.audioAdvisory;
      const warnings = [...advisory.notes];

      if (domAudioTracks && inspected.audioTracks.length > 0 && domAudioTracks.length === 0) {
        audioDecodable = false;
        warnings.push(
          `Audio track (${inspected.audioCodec ?? 'unknown'}) was not enabled by the browser audio decoder.`,
        );
      } else if (domAudioTracks && domAudioTracks.length > 0) {
        audioDecodable = true;
      }

      const isPartial = audioDecodable === false;
      const status: MediaProbeStatus = isPartial ? 'partial' : 'ready';
      const errorCode: MediaErrorCode | undefined = isPartial
        ? 'MEDIA_AUDIO_DECODE_FAILED'
        : undefined;

      const meta = buildMetadataFromParts({
        file,
        inspected,
        duration,
        width,
        height,
        probeStatus: status,
        videoDecodable: true,
        audioDecodable,
        warnings,
        errorCode,
      });

      playbackDiagnostics.record({
        event: 'probe_complete',
        video,
        mediaGeneration,
        reason: `status=${status} (${width}x${height}, ${duration.toFixed(1)}s) in ${elapsedMs}ms`,
      });

      cleanup();
      resolve({
        status,
        container: inspected.container,
        duration,
        width,
        height,
        videoCodec: inspected.videoCodec,
        videoProfile: inspected.videoProfile,
        bitDepth: inspected.bitDepth,
        chromaFormat: inspected.chromaFormat,
        frameRate: inspected.frameRate,
        hdrFormat: inspected.hdrFormat,
        audioCodec: inspected.audioCodec,
        videoDecodable: true,
        audioDecodable,
        errorCode,
        warnings,
        probeDurationMs: elapsedMs,
        metadata: meta,
        inspected,
      });
    };

    const checkFrameReady = () => {
      if (settled) return;
      if (video.videoWidth > 0 && video.videoHeight > 0 && video.readyState >= 2) {
        sawFrame = true;
        succeed();
        return;
      }

      // If metadata loaded and element has current/future data but hasn't populated dimensions yet,
      // nudge muted micro-play once so hardware decoders allocate a frame
      if (
        ownedTempVideo &&
        sawMetadata &&
        !kickPlayAttempted &&
        video.readyState >= 2 &&
        video.videoWidth === 0
      ) {
        kickPlayAttempted = true;
        void ownedTempVideo.play().catch(() => undefined);
      }
    };

    const armFirstFrameTimer = () => {
      if (frameTimer !== null) return;
      if (metaTimer !== null) {
        globalThis.clearTimeout(metaTimer);
        metaTimer = null;
      }

      const midMeta = buildMetadataFromParts({
        file,
        inspected,
        duration:
          Number.isFinite(video.duration) && video.duration > 0
            ? video.duration
            : (inspected.durationSec ?? 0),
        width: video.videoWidth || inspected.width || 0,
        height: video.videoHeight || inspected.height || 0,
        probeStatus: 'testing_playback',
        videoDecodable: 'unknown',
        audioDecodable: advisory.audioAdvisory,
        warnings: advisory.notes,
      });
      options.onProgress?.('testing_playback', midMeta);

      frameTimer = globalThis.setTimeout(() => {
        if (settled || sawFrame) return;
        const classified = classifyFailure({
          inspected,
          mediaError: video.error,
          advisory,
          hadMetadata: true,
          timedOut: true,
        });
        failWith(classified.code, classified.status, classified.message, video.error);
      }, firstFrameTimeoutMs);
    };

    const onLoadedMetadata = () => {
      sawMetadata = true;
      armFirstFrameTimer();
      checkFrameReady();
    };

    const onLoadedData = () => {
      sawMetadata = true;
      armFirstFrameTimer();
      checkFrameReady();
    };

    const onCanPlay = () => {
      sawMetadata = true;
      armFirstFrameTimer();
      checkFrameReady();
    };

    const onResize = () => {
      checkFrameReady();
    };

    const onPlaying = () => {
      if (ownedTempVideo) {
        ownedTempVideo.pause();
      }
      checkFrameReady();
    };

    const onError = () => {
      const classified = classifyFailure({
        inspected,
        mediaError: video.error,
        advisory,
        hadMetadata: sawMetadata,
        timedOut: false,
      });
      failWith(classified.code, classified.status, classified.message, video.error);
    };

    const onAbort = () => {
      if (!signal?.aborted) return;
      failWith('MEDIA_PROBE_CANCELLED', 'cancelled', 'Media probe cancelled.', null);
    };

    const onSignalAbort = () => {
      failWith('MEDIA_PROBE_CANCELLED', 'cancelled', 'Media probe cancelled.', null);
    };

    // Register all listeners BEFORE assigning src
    video.addEventListener('loadedmetadata', onLoadedMetadata);
    video.addEventListener('loadeddata', onLoadedData);
    video.addEventListener('canplay', onCanPlay);
    video.addEventListener('resize', onResize);
    video.addEventListener('playing', onPlaying);
    video.addEventListener('error', onError);
    video.addEventListener('abort', onAbort);
    signal?.addEventListener('abort', onSignalAbort, { once: true });

    metaTimer = globalThis.setTimeout(() => {
      if (settled || sawMetadata) return;
      const classified = classifyFailure({
        inspected,
        mediaError: video.error,
        advisory,
        hadMetadata: false,
        timedOut: true,
      });
      failWith(classified.code, classified.status, classified.message, video.error);
    }, metadataTimeoutMs);

    // Assign src and trigger load if changed
    if (video.getAttribute('src') !== objectUrl) {
      video.src = objectUrl;
      video.load();
    } else if (video.readyState >= 1) {
      onLoadedMetadata();
    }
  });
}

/**
 * Mode B helper: ensures source video starts producing frames, detects autoplay blocks,
 * invokes HTMLMediaElement.captureStream(), waits for live video tracks, and distinguishes
 * missing/unsupported audio from missing video capture.
 */
export async function captureLocalVideoElementStream(params: {
  videoElement: HTMLVideoElement;
  inspected: InspectedMediaInfo;
  signal?: AbortSignal;
  trackTimeoutMs?: number;
  mediaGeneration?: number | null;
}): Promise<{
  capturedStream: MediaStream;
  videoTrack: MediaStreamTrack;
  autoplayBlocked: boolean;
  audioWarning: string | null;
}> {
  const {
    videoElement,
    inspected,
    signal,
    trackTimeoutMs = 4500,
    mediaGeneration = null,
  } = params;

  if (signal?.aborted) {
    throw new LocalMediaError('MEDIA_PROBE_CANCELLED', 'Capture cancelled.');
  }

  const captureCapable = videoElement as HTMLVideoElement & {
    captureStream?: () => MediaStream;
    mozCaptureStream?: () => MediaStream;
  };
  const captureFn = captureCapable.captureStream ?? captureCapable.mozCaptureStream;
  if (typeof captureFn !== 'function') {
    throw new LocalMediaError(
      'MEDIA_CAPTURE_UNSUPPORTED',
      'HTMLMediaElement.captureStream() is not supported in this browser. Share this movie using browser tab sharing.',
    );
  }

  playbackDiagnostics.record({
    event: 'capture_start',
    video: videoElement,
    mediaGeneration,
    reason: 'Starting captureStream() on decoded local movie',
  });

  let autoplayBlocked = false;
  try {
    await videoElement.play();
  } catch (err) {
    if (err instanceof DOMException && err.name === 'NotAllowedError') {
      autoplayBlocked = true;
    }
  }

  const capturedStream = captureFn.call(videoElement);
  let videoTrack =
    capturedStream.getVideoTracks().find((t) => t.readyState === 'live') ??
    capturedStream.getVideoTracks()[0] ??
    null;

  if (!videoTrack) {
    videoTrack = await new Promise<MediaStreamTrack | null>((resolve) => {
      const timer = globalThis.setTimeout(() => {
        cleanupListeners();
        resolve(capturedStream.getVideoTracks()[0] ?? null);
      }, trackTimeoutMs);

      const onAddTrack = (ev: MediaStreamTrackEvent) => {
        if (ev.track.kind === 'video') {
          globalThis.clearTimeout(timer);
          cleanupListeners();
          resolve(ev.track);
        }
      };

      const onAbort = () => {
        globalThis.clearTimeout(timer);
        cleanupListeners();
        resolve(null);
      };

      const cleanupListeners = () => {
        capturedStream.removeEventListener('addtrack', onAddTrack);
        signal?.removeEventListener('abort', onAbort);
      };

      capturedStream.addEventListener('addtrack', onAddTrack);
      signal?.addEventListener('abort', onAbort, { once: true });
    });
  }

  if (signal?.aborted) {
    throw new LocalMediaError('MEDIA_PROBE_CANCELLED', 'Capture cancelled.');
  }

  if (!videoTrack || videoTrack.readyState !== 'live') {
    if (autoplayBlocked) {
      throw new LocalMediaError(
        'MEDIA_AUTOPLAY_BLOCKED',
        'Playback was blocked by browser autoplay policy before capture could produce frames. Click Play / Enable Playback and try again.',
      );
    }
    throw new LocalMediaError(
      'MEDIA_CAPTURE_TRACK_TIMEOUT',
      'Movie decoded locally, but captureStream() did not produce a live video track. Share this movie using browser tab sharing instead.',
    );
  }

  let audioWarning: string | null = null;
  if (capturedStream.getAudioTracks().length === 0 && inspected.audioTracks.length > 0) {
    const firstAudio = inspected.audioTracks[0]?.codec ?? 'current audio';
    audioWarning = `Video stream is active, but no audio track could be captured (${firstAudio} may not be decodable by this browser).`;
  }

  playbackDiagnostics.record({
    event: 'capture_complete',
    video: videoElement,
    mediaGeneration,
    reason: `Captured videoTracks=${capturedStream.getVideoTracks().length}, audioTracks=${capturedStream.getAudioTracks().length}`,
  });

  return {
    capturedStream,
    videoTrack,
    autoplayBlocked,
    audioWarning,
  };
}
