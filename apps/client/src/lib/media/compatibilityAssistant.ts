import type { LocalMediaMetadata, MediaErrorCode } from '@cinetogether/shared';

export type CompatibilityTier = 1 | 2 | 3 | 4 | 5;

export interface FfmpegCommandSuggestion {
  id: 'inspect' | 'remux' | 'audio_convert' | 'transcode_sdr' | 'transcode_hdr';
  title: string;
  description: string;
  qualityImpact: string;
  command: string;
}

export interface CompatibilityRecommendation {
  tier: CompatibilityTier;
  tierLabel: string;
  headline: string;
  explanation: string;
  qualityImpact: string;
  alternatives: string[];
  commands: FfmpegCommandSuggestion[];
}

function buildOutputBaseName(fileName: string): string {
  const stripped = fileName.replace(/\.[^.]+$/, '') || 'movie';
  return `${stripped}.cinetogether.mp4`;
}

function sanitizeShellFileName(fileName: string): string {
  return fileName.replace(/"/g, '\\"');
}

export function buildCompatibilityRecommendation(params: {
  metadata: LocalMediaMetadata | null;
  errorCode?: MediaErrorCode | null;
  errorMessage?: string | null;
  selectedAudioTrackIndex?: number;
  selectedSubtitleTrackIndex?: number | null;
  viewingMode?: string;
}): CompatibilityRecommendation | null {
  const { metadata, errorCode, errorMessage } = params;
  if (!metadata) return null;

  const audioIdx = params.selectedAudioTrackIndex ?? 0;
  const subIdx = params.selectedSubtitleTrackIndex;
  const safeInput = sanitizeShellFileName(metadata.fileName);
  const safeOutput = sanitizeShellFileName(buildOutputBaseName(metadata.fileName));

  const subFlags =
    subIdx !== null && subIdx !== undefined
      ? ` -map 0:s:${subIdx}? -c:s mov_text`
      : '';

  const inspectCmd: FfmpegCommandSuggestion = {
    id: 'inspect',
    title: 'Inspect actual streams with ffprobe',
    description: 'Reads exact video/audio/subtitle codecs without modifying your file.',
    qualityImpact: 'None (read-only)',
    command: `ffprobe -v error -show_format -show_streams -of json "${safeInput}"`,
  };

  const remuxCmd: FfmpegCommandSuggestion = {
    id: 'remux',
    title: 'Lossless remux to MP4 (keeps original video & audio)',
    description:
      'Use only when video is already H.264/HEVC/AV1 supported by the browser and audio is AAC/Opus/MP3.',
    qualityImpact: 'Lossless (0% video/audio quality loss; completes in seconds)',
    command: `ffmpeg -i "${safeInput}" -map 0:v:0 -map 0:a:${audioIdx}?${subFlags} -c copy -movflags +faststart "${safeOutput}"`,
  };

  const audioOnlyCmd: FfmpegCommandSuggestion = {
    id: 'audio_convert',
    title: `Keep original video + convert audio track #${audioIdx + 1} to AAC`,
    description:
      'Preserves 100% of original video quality while converting AC-3/E-AC-3/DTS/TrueHD audio to stereo AAC.',
    qualityImpact: 'Zero video quality loss; fast conversion (1–3 minutes)',
    command: `ffmpeg -i "${safeInput}" -map 0:v:0 -map 0:a:${audioIdx}?${subFlags} -c:v copy -c:a aac -ac 2 -b:a 256k -movflags +faststart "${safeOutput}"`,
  };

  const isHdr = Boolean(
    metadata.hdrFormat &&
      (metadata.hdrFormat.includes('HDR') || metadata.hdrFormat.includes('PQ') || metadata.hdrFormat.includes('HLG')),
  );

  const transcodeCmd: FfmpegCommandSuggestion = isHdr
    ? {
        id: 'transcode_hdr',
        title: 'Convert HDR 10-bit video to 8-bit SDR H.264 + AAC MP4',
        description:
          'Applies zscale/tonemap color conversion so HDR colors do not look washed out in 8-bit SDR browsers.',
        qualityImpact:
          'Re-encodes video to 8-bit SDR MP4 (requires CPU time; original file is preserved untouched)',
        command: `ffmpeg -i "${safeInput}" -map 0:v:0 -map 0:a:${audioIdx}? -vf "zscale=t=linear:npl=100,format=gbrpf32le,zscale=p=bt709,tonemap=tonemap=hable:desat=0,zscale=t=bt709:m=bt709:r=tv,format=yuv420p" -c:v libx264 -preset fast -crf 18 -c:a aac -ac 2 -b:a 256k -movflags +faststart "${safeOutput}"`,
      }
    : {
        id: 'transcode_sdr',
        title: 'Convert video to universal 8-bit H.264 + AAC MP4',
        description:
          'Produces an MP4 file broadly playable in Chrome and Edge at original resolution and frame rate.',
        qualityImpact:
          'High-quality re-encode (CRF 18, yuv420p; takes several minutes depending on CPU; original file untouched)',
        command: `ffmpeg -i "${safeInput}" -map 0:v:0 -map 0:a:${audioIdx}? -c:v libx264 -preset fast -crf 18 -pix_fmt yuv420p -c:a aac -ac 2 -b:a 256k -movflags +faststart "${safeOutput}"`,
      };

  // Tier 1: Healthy & compatible
  if (
    metadata.probeStatus === 'ready' &&
    metadata.videoDecodable !== false &&
    metadata.audioDecodable !== false &&
    !errorCode
  ) {
    return {
      tier: 1,
      tierLabel: 'Tier 1 — Native Browser Playback',
      headline: 'Video and audio are compatible. No conversion required.',
      explanation:
        'Your browser decoded this movie directly from disk at full original quality.',
      qualityImpact: 'Original source quality preserved',
      alternatives: ['Ready for Synchronized Local Playback (Mode A) and Local Streaming (Mode B).'],
      commands: [inspectCmd],
    };
  }

  // Timeout
  if (metadata.probeStatus === 'timeout' || errorCode === 'MEDIA_METADATA_TIMEOUT') {
    return {
      tier: 1,
      tierLabel: 'Probe Timeout — Retry or Test Native Playback',
      headline: 'The movie probe timed out. Retry or open the Native Playback Test.',
      explanation:
        'Large multi-gigabyte files or slow external disks can take longer to initialize metadata or keyframes. This does not automatically mean the codec is unsupported.',
      qualityImpact: 'No conversion needed if Native Playback Test succeeds',
      alternatives: [
        'Click Retry Probe to give the decoder another attempt.',
        'Enable Native Playback Test to play directly with raw browser controls.',
        'Check stream codecs with ffprobe if repeated timeouts occur.',
      ],
      commands: [inspectCmd, remuxCmd],
    };
  }

  // Mode B capture failure even though local playback works
  if (
    errorCode === 'MEDIA_CAPTURE_UNSUPPORTED' ||
    errorCode === 'MEDIA_CAPTURE_TRACK_TIMEOUT'
  ) {
    return {
      tier: 5,
      tierLabel: 'Tier 5 — Browser Capture Fallback',
      headline: 'The movie plays locally, but WebRTC capture failed.',
      explanation:
        errorMessage ||
        'Your browser decoded the video, but captureStream() did not provide live video frames for Mode B streaming.',
      qualityImpact: 'Tab/Screen sharing uses real-time video encoding rather than original quality',
      alternatives: [
        'Use Mode A (Synchronized Local Playback) if your friend also has the movie file.',
        'Open the movie in a Chrome/Edge tab and share that tab in Mode C (Screen Sharing).',
      ],
      commands: [inspectCmd],
    };
  }

  // Tier 3: Video decodable, audio unsupported (e.g., AC-3 / E-AC-3 / DTS / TrueHD)
  if (
    metadata.videoDecodable === true &&
    (metadata.audioDecodable === false ||
      metadata.probeStatus === 'partial' ||
      errorCode === 'MEDIA_AUDIO_DECODE_FAILED')
  ) {
    const audioName = metadata.audioCodec ?? 'this audio track';
    return {
      tier: 3,
      tierLabel: 'Tier 3 — Audio-Only Conversion (Video Preserved)',
      headline: 'Video is compatible, but the current audio track may not be supported.',
      explanation: `Video decoded (${metadata.width}×${metadata.height}), while audio (${audioName}) could not be decoded natively by the browser. Converting only audio preserves 100% of video quality.`,
      qualityImpact: 'Zero video quality loss; audio converted to AAC 256 kbps',
      alternatives: [
        'Try Microsoft Edge (supports additional audio/video decoders on Windows).',
        'Run the local FFmpeg audio-only conversion command (-c:v copy -c:a aac).',
        'Play the file in VLC and use Mode C (Screen Sharing / Entire Screen).',
      ],
      commands: [audioOnlyCmd, inspectCmd],
    };
  }

  // Tier 2: Container unsuitable (AVI/FLV/MPEG-TS/broken container)
  if (errorCode === 'MEDIA_CONTAINER_UNSUPPORTED') {
    return {
      tier: 2,
      tierLabel: 'Tier 2 — Container Remux / Conversion',
      headline: `The ${metadata.container?.toUpperCase() ?? 'media'} container is not natively supported by this browser.`,
      explanation:
        'If the video stream inside is H.264 + AAC, lossless remuxing (-c copy) switches the container to MP4 in seconds. If the codecs themselves are unsupported, transcode to H.264 + AAC.',
      qualityImpact: 'Lossless when remuxing compatible streams; slight loss only if video transcode is required',
      alternatives: [
        'Inspect streams with ffprobe first, then remux or convert locally with FFmpeg.',
        'Or play in VLC and use Mode C (Screen Sharing).',
      ],
      commands: [inspectCmd, remuxCmd, transcodeCmd],
    };
  }

  // Tier 4: Video codec/profile/bit depth unsupported (e.g., 10-bit HEVC, H.264 Hi10P, etc.)
  const codecSummary = [
    metadata.videoCodec,
    metadata.videoProfile,
    metadata.bitDepth ? `${metadata.bitDepth}-bit` : undefined,
    metadata.hdrFormat,
  ]
    .filter(Boolean)
    .join(' · ');

  return {
    tier: 4,
    tierLabel: 'Tier 4 — Local Video Conversion or External Player',
    headline: codecSummary
      ? `The file could not be decoded (${codecSummary}).`
      : 'The video uses a codec or profile your browser could not decode.',
    explanation:
      metadata.bitDepth && metadata.bitDepth >= 10
        ? `Your browser failed to initialize decoding for this ${codecSummary || '10-bit'} stream. Many browsers reject 10-bit H.264 (Hi10P) or HEVC Main 10 without compatible system/hardware decoders. Converting to 8-bit H.264 + AAC MP4 gives universal playback.`
        : 'The file could not be decoded by this browser. Try Microsoft Edge, open it in VLC with Screen Sharing, or locally convert it with FFmpeg.',
    qualityImpact:
      'Transcoding re-encodes video (CRF 18 H.264 keeps high visual fidelity); original file is never modified',
    alternatives: [
      'Try opening this room in Microsoft Edge (Windows hardware HEVC support if installed).',
      'Test raw decoding with Native Playback Test to rule out app probing issues.',
      'Convert locally with FFmpeg to MP4 (8-bit H.264 + AAC) — never uploaded to Render.',
      'Play in VLC / desktop player and share via Mode C (Screen Sharing).',
    ],
    commands: [transcodeCmd, inspectCmd],
  };
}
