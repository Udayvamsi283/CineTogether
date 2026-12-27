import type { InspectedMediaInfo } from './mediaInspector';

export interface BrowserCapabilities {
  secureContext: boolean;
  webrtc: boolean;
  getUserMedia: boolean;
  getDisplayMedia: boolean;
  captureStream: boolean;
  fullscreen: boolean;
  webWorkers: boolean;
  webCrypto: boolean;
  mediaCapabilities: boolean;
  codecs: {
    h264AacMp4: boolean;
    hevc: boolean;
    av1: boolean;
    vp9OpusWebm: boolean;
    aac: boolean;
    opus: boolean;
    ac3: boolean;
    eac3: boolean;
  };
}

export function detectBrowserCapabilities(): BrowserCapabilities {
  const isBrowser = typeof window !== 'undefined' && typeof document !== 'undefined';
  if (!isBrowser) {
    return {
      secureContext: false,
      webrtc: false,
      getUserMedia: false,
      getDisplayMedia: false,
      captureStream: false,
      fullscreen: false,
      webWorkers: false,
      webCrypto: false,
      mediaCapabilities: false,
      codecs: {
        h264AacMp4: false,
        hevc: false,
        av1: false,
        vp9OpusWebm: false,
        aac: false,
        opus: false,
        ac3: false,
        eac3: false,
      },
    };
  }

  const probeVideo = document.createElement('video') as HTMLVideoElement & {
    captureStream?: () => MediaStream;
    mozCaptureStream?: () => MediaStream;
  };

  const canPlay = (mime: string): boolean => {
    try {
      return probeVideo.canPlayType(mime) !== '';
    } catch {
      return false;
    }
  };

  return {
    secureContext: Boolean(window.isSecureContext),
    webrtc: typeof RTCPeerConnection !== 'undefined',
    getUserMedia: Boolean(navigator.mediaDevices?.getUserMedia),
    getDisplayMedia: Boolean(navigator.mediaDevices?.getDisplayMedia),
    captureStream:
      typeof probeVideo.captureStream === 'function' ||
      typeof probeVideo.mozCaptureStream === 'function',
    fullscreen: Boolean(
      document.fullscreenEnabled ||
        document.documentElement.requestFullscreen,
    ),
    webWorkers: typeof Worker !== 'undefined',
    webCrypto: Boolean(window.crypto?.subtle),
    mediaCapabilities: Boolean(navigator.mediaCapabilities?.decodingInfo),
    codecs: {
      h264AacMp4: canPlay('video/mp4; codecs="avc1.42E01E, mp4a.40.2"'),
      hevc:
        canPlay('video/mp4; codecs="hvc1.1.6.L93.B0"') ||
        canPlay('video/mp4; codecs="hev1.1.6.L93.B0"'),
      av1: canPlay('video/mp4; codecs="av01.0.04M.08"'),
      vp9OpusWebm: canPlay('video/webm; codecs="vp9, opus"'),
      aac: canPlay('audio/mp4; codecs="mp4a.40.2"'),
      opus: canPlay('audio/webm; codecs="opus"'),
      ac3: canPlay('audio/mp4; codecs="ac-3"'),
      eac3: canPlay('audio/mp4; codecs="ec-3"'),
    },
  };
}

/**
 * Advisory capability query using MediaCapabilities and canPlayType.
 * Never used as sole proof to reject a locally playable file.
 */
export async function assessAdvisoryStreamCapabilities(
  inspected: InspectedMediaInfo,
): Promise<{
  videoAdvisory: boolean | 'unknown';
  audioAdvisory: boolean | 'unknown';
  notes: string[];
}> {
  const notes: string[] = [...inspected.warnings];
  if (typeof document === 'undefined') {
    return { videoAdvisory: 'unknown', audioAdvisory: 'unknown', notes };
  }

  const probe = document.createElement('video');
  let videoAdvisory: boolean | 'unknown' = 'unknown';
  let audioAdvisory: boolean | 'unknown' = 'unknown';

  const containerMime =
    inspected.mimeHint && inspected.mimeHint !== 'video/x-matroska'
      ? inspected.mimeHint
      : 'video/mp4';

  // Video advisory check
  if (inspected.rfcVideoCodec) {
    const canPlay = probe.canPlayType(`${containerMime}; codecs="${inspected.rfcVideoCodec}"`);
    if (canPlay === 'probably' || canPlay === 'maybe') {
      videoAdvisory = true;
    }

    if (typeof navigator !== 'undefined' && navigator.mediaCapabilities?.decodingInfo) {
      try {
        const info = await navigator.mediaCapabilities.decodingInfo({
          type: 'file',
          video: {
            contentType: `video/mp4; codecs="${inspected.rfcVideoCodec}"`,
            width: inspected.width ?? 1920,
            height: inspected.height ?? 1080,
            bitrate: 5_000_000,
            framerate: inspected.frameRate ?? 24,
          },
        });
        videoAdvisory = info.supported;
      } catch {
        // Malformed/exotic codec string — leave advisory as-is and let HTMLVideoElement decide
      }
    }
  } else if (inspected.rawVideoCodecId) {
    if (inspected.rawVideoCodecId === 'V_MPEG4/ISO/AVC') videoAdvisory = true;
    if (inspected.rawVideoCodecId === 'V_VP8' || inspected.rawVideoCodecId === 'V_VP9') {
      videoAdvisory = true;
    }
  }

  // Audio advisory check (check primary audio track)
  const primaryAudio = inspected.audioTracks[0];
  if (primaryAudio) {
    const raw = primaryAudio.rawCodecId ?? '';
    if (
      raw === 'A_TRUEHD' ||
      raw === 'A_MLP' ||
      raw.startsWith('A_DTS') ||
      raw === 'mlpa'
    ) {
      audioAdvisory = false;
      notes.push(
        `Audio track 1 uses ${primaryAudio.codec}, which browsers generally cannot decode natively.`,
      );
    } else if (raw === 'A_AC3' || raw === 'ac-3' || raw === 'A_EAC3' || raw === 'ec-3') {
      const rfc = raw.includes('EAC3') || raw === 'ec-3' ? 'ec-3' : 'ac-3';
      let supported = probe.canPlayType(`audio/mp4; codecs="${rfc}"`) !== '';
      if (!supported && typeof navigator !== 'undefined' && navigator.mediaCapabilities?.decodingInfo) {
        try {
          const info = await navigator.mediaCapabilities.decodingInfo({
            type: 'file',
            audio: {
              contentType: `audio/mp4; codecs="${rfc}"`,
              channels: String(primaryAudio.channels ?? 6),
              bitrate: 384_000,
              samplerate: 48_000,
            },
          });
          supported = info.supported;
        } catch {
          // Ignore unsupported query
        }
      }
      audioAdvisory = supported;
      if (!supported) {
        notes.push(
          `Audio track 1 uses ${primaryAudio.codec}; this browser may play video silently unless audio is converted to AAC.`,
        );
      }
    } else if (inspected.rfcAudioCodec) {
      const canAudio = probe.canPlayType(`audio/mp4; codecs="${inspected.rfcAudioCodec}"`);
      if (canAudio !== '') audioAdvisory = true;
    }
  }

  return { videoAdvisory, audioAdvisory, notes };
}

export function checkVideoFileCompatibility(file: File): {
  likelySupported: boolean;
  note?: string;
} {
  const nameLower = file.name.toLowerCase();
  const typeLower = file.type.toLowerCase();
  const probe = typeof document !== 'undefined' ? document.createElement('video') : null;

  if (typeLower && probe && probe.canPlayType(typeLower) === 'probably') {
    return { likelySupported: true };
  }

  if (nameLower.endsWith('.mkv') || typeLower.includes('matroska')) {
    return {
      likelySupported: true,
      note: 'MKV container detected. Testing actual browser video & audio decoding locally...',
    };
  }

  if (nameLower.endsWith('.avi') || nameLower.endsWith('.wmv') || nameLower.endsWith('.flv')) {
    return {
      likelySupported: false,
      note: 'This container format is rarely supported natively in browsers. Attempting verification first...',
    };
  }

  return { likelySupported: true };
}
