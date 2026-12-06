export interface BrowserCapabilities {
  secureContext: boolean;
  webrtc: boolean;
  getUserMedia: boolean;
  getDisplayMedia: boolean;
  captureStream: boolean;
  fullscreen: boolean;
  webWorkers: boolean;
  webCrypto: boolean;
  codecs: {
    h264AacMp4: boolean;
    hevc: boolean;
    av1: boolean;
    vp9OpusWebm: boolean;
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
      codecs: {
        h264AacMp4: false,
        hevc: false,
        av1: false,
        vp9OpusWebm: false,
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
    codecs: {
      h264AacMp4: canPlay('video/mp4; codecs="avc1.42E01E, mp4a.40.2"'),
      hevc: canPlay('video/mp4; codecs="hvc1.1.6.L93.B0"'),
      av1: canPlay('video/mp4; codecs="av01.0.04M.08"'),
      vp9OpusWebm: canPlay('video/webm; codecs="vp9, opus"'),
    },
  };
}

export function checkVideoFileCompatibility(file: File): {
  likelySupported: boolean;
  note?: string;
} {
  const nameLower = file.name.toLowerCase();
  const typeLower = file.type.toLowerCase();
  const probe = document.createElement('video');

  if (typeLower && probe.canPlayType(typeLower) === 'probably') {
    return { likelySupported: true };
  }

  if (nameLower.endsWith('.mkv') || typeLower.includes('matroska')) {
    return {
      likelySupported: probe.canPlayType('video/x-matroska') !== '',
      note: 'MKV container detected. Chrome/Edge decode H.264/VP9 MKVs, while HEVC/AC3/DTS audio tracks may lack browser codec support. MP4 (H.264 + AAC) is recommended for broad compatibility.',
    };
  }

  if (nameLower.endsWith('.avi') || nameLower.endsWith('.wmv') || nameLower.endsWith('.flv')) {
    return {
      likelySupported: false,
      note: 'This container format is rarely supported in browsers. We will still attempt native playback, or convert to MP4 (H.264 + AAC).',
    };
  }

  if (typeLower && probe.canPlayType(typeLower) === '') {
    return {
      likelySupported: false,
      note: 'Browser reports this MIME type may not play natively. We will verify with the video decoder.',
    };
  }

  return { likelySupported: true };
}
