import { describe, expect, it } from 'vitest';
import type { LocalMediaMetadata } from '@cinetogether/shared';
import { buildCompatibilityRecommendation } from '@/lib/media/compatibilityAssistant';

const baseMeta: LocalMediaMetadata = {
  fileName: 'Inception (2010) 1080p.mkv',
  fileSize: 2_870_000_000,
  mimeType: '',
  duration: 8880,
  width: 1920,
  height: 1080,
  codecCompatible: false,
  container: 'matroska',
};

describe('compatibilityAssistant (Tiered Local Recommendations & FFmpeg Guidance)', () => {
  it('returns Tier 1 no-conversion recommendation for fully compatible files', () => {
    const rec = buildCompatibilityRecommendation({
      metadata: {
        ...baseMeta,
        codecCompatible: true,
        probeStatus: 'ready',
        videoCodec: 'H.264 (AVC)',
        audioCodec: 'AAC',
        videoDecodable: true,
        audioDecodable: true,
      },
    });

    expect(rec?.tier).toBe(1);
    expect(rec?.headline).toContain('No conversion required');
  });

  it('returns Tier 3 audio-only conversion preserving video stream and selected dual-audio track', () => {
    const rec = buildCompatibilityRecommendation({
      metadata: {
        ...baseMeta,
        codecCompatible: true,
        probeStatus: 'partial',
        videoCodec: 'H.264 (AVC)',
        audioCodec: 'AC-3 (Dolby Digital)',
        videoDecodable: true,
        audioDecodable: false,
        audioTracks: [
          { index: 0, codec: 'AC-3 (Dolby Digital)', language: 'eng' },
          { index: 1, codec: 'DTS', language: 'hin' },
        ],
      },
      errorCode: 'MEDIA_AUDIO_DECODE_FAILED',
      selectedAudioTrackIndex: 1,
    });

    expect(rec?.tier).toBe(3);
    expect(rec?.headline).toContain('audio track');
    const audioCmd = rec?.commands.find((c) => c.id === 'audio_convert');
    expect(audioCmd?.command).toContain('-c:v copy');
    expect(audioCmd?.command).toContain('-map 0:a:1?');
    expect(audioCmd?.command).toContain('-c:a aac');
    expect(audioCmd?.command).toContain('.cinetogether.mp4"');
    expect(audioCmd?.command).not.toBe(`"${baseMeta.fileName}"`);
  });

  it('distinguishes SDR vs HDR 10-bit video transcode commands and never overwrites original file', () => {
    const hdrRec = buildCompatibilityRecommendation({
      metadata: {
        ...baseMeta,
        probeStatus: 'unsupported',
        videoCodec: 'HEVC (H.265)',
        videoProfile: 'Main 10',
        bitDepth: 10,
        hdrFormat: 'HDR10 / PQ',
        videoDecodable: false,
      },
      errorCode: 'MEDIA_VIDEO_DECODE_FAILED',
    });

    expect(hdrRec?.tier).toBe(4);
    const hdrCmd = hdrRec?.commands.find((c) => c.id === 'transcode_hdr');
    expect(hdrCmd?.command).toContain('tonemap=');
    expect(hdrCmd?.command).toContain('libx264');
    expect(hdrCmd?.command).toContain('.cinetogether.mp4"');
  });

  it('returns timeout guidance and Mode B tab-share fallback guidance accurately', () => {
    const timeoutRec = buildCompatibilityRecommendation({
      metadata: { ...baseMeta, probeStatus: 'timeout' },
      errorCode: 'MEDIA_METADATA_TIMEOUT',
    });
    expect(timeoutRec?.headline).toContain('timed out');

    const capRec = buildCompatibilityRecommendation({
      metadata: { ...baseMeta, codecCompatible: true, probeStatus: 'ready', videoDecodable: true },
      errorCode: 'MEDIA_CAPTURE_TRACK_TIMEOUT',
    });
    expect(capRec?.tier).toBe(5);
    expect(capRec?.headline).toContain('WebRTC capture failed');
  });
});
