import type { MediaAudioTrackInfo, MediaSubtitleTrackInfo } from '@cinetogether/shared';

export interface InspectedMediaInfo {
  container: string;
  mimeHint: string | null;
  durationSec?: number;
  width?: number;
  height?: number;
  videoCodec?: string;
  rawVideoCodecId?: string;
  rfcVideoCodec?: string;
  videoProfile?: string;
  bitDepth?: number;
  chromaFormat?: string;
  frameRate?: number;
  hdrFormat?: string;
  audioCodec?: string;
  rawAudioCodecId?: string;
  rfcAudioCodec?: string;
  audioTracks: MediaAudioTrackInfo[];
  subtitleTracks: MediaSubtitleTrackInfo[];
  warnings: string[];
}

const KNOWN_MKV_VIDEO_CODECS: Record<string, { label: string; rfcPrefix?: string }> = {
  'V_MPEG4/ISO/AVC': { label: 'H.264 (AVC)', rfcPrefix: 'avc1' },
  'V_MPEGH/ISO/HEVC': { label: 'HEVC (H.265)', rfcPrefix: 'hvc1' },
  V_AV1: { label: 'AV1', rfcPrefix: 'av01' },
  V_VP9: { label: 'VP9', rfcPrefix: 'vp09' },
  V_VP8: { label: 'VP8', rfcPrefix: 'vp8' },
  V_MPEG2: { label: 'MPEG-2' },
  V_MPEG1: { label: 'MPEG-1' },
  'V_MS/VFW/FOURCC': { label: 'VfW Video' },
};

const KNOWN_MKV_AUDIO_CODECS: Record<string, { label: string; rfc?: string }> = {
  A_AAC: { label: 'AAC', rfc: 'mp4a.40.2' },
  'A_AAC/MPEG4/LC': { label: 'AAC-LC', rfc: 'mp4a.40.2' },
  'A_AAC/MPEG4/MAIN': { label: 'AAC Main', rfc: 'mp4a.40.1' },
  'A_AAC/MPEG2/LC': { label: 'AAC-LC', rfc: 'mp4a.40.2' },
  'A_AAC/MPEG4/SBR': { label: 'HE-AAC', rfc: 'mp4a.40.5' },
  A_AC3: { label: 'AC-3 (Dolby Digital)', rfc: 'ac-3' },
  A_EAC3: { label: 'E-AC-3 (Dolby Digital Plus)', rfc: 'ec-3' },
  A_TRUEHD: { label: 'Dolby TrueHD' },
  A_MLP: { label: 'MLP' },
  A_DTS: { label: 'DTS' },
  'A_DTS/EXPRESS': { label: 'DTS Express' },
  'A_DTS/LOSSLESS': { label: 'DTS-HD MA' },
  A_OPUS: { label: 'Opus', rfc: 'opus' },
  A_VORBIS: { label: 'Vorbis', rfc: 'vorbis' },
  A_FLAC: { label: 'FLAC', rfc: 'flac' },
  'A_MPEG/L3': { label: 'MP3', rfc: 'mp3' },
  'A_PCM/INT/LIT': { label: 'PCM' },
  'A_PCM/INT/BIG': { label: 'PCM' },
  'A_PCM/FLOAT/IEEE': { label: 'PCM Float' },
};

const KNOWN_MKV_SUBTITLE_CODECS: Record<string, string> = {
  'S_TEXT/UTF8': 'SRT / UTF-8',
  'S_TEXT/ASS': 'ASS / SSA',
  'S_TEXT/SSA': 'SSA',
  'S_TEXT/WEBVTT': 'WebVTT',
  'S_HDMV/PGS': 'PGS (Image)',
  S_VOBSUB: 'VobSub (Image)',
  'S_DVBSUB': 'DVB Subtitle',
};

const KNOWN_ISOBMFF_VIDEO: Record<string, string> = {
  avc1: 'H.264 (AVC)',
  avc3: 'H.264 (AVC)',
  hvc1: 'HEVC (H.265)',
  hev1: 'HEVC (H.265)',
  av01: 'AV1',
  vp09: 'VP9',
  vp08: 'VP8',
  mp4v: 'MPEG-4 Visual',
};

const KNOWN_ISOBMFF_AUDIO: Record<string, { label: string; rfc: string }> = {
  mp4a: { label: 'AAC', rfc: 'mp4a.40.2' },
  'ac-3': { label: 'AC-3 (Dolby Digital)', rfc: 'ac-3' },
  'ec-3': { label: 'E-AC-3 (Dolby Digital Plus)', rfc: 'ec-3' },
  Opus: { label: 'Opus', rfc: 'opus' },
  fLaC: { label: 'FLAC', rfc: 'flac' },
  alac: { label: 'ALAC', rfc: 'alac' },
  mlpa: { label: 'Dolby TrueHD', rfc: 'mlpa' },
};

async function readSlice(blob: Blob, start: number, end: number): Promise<Uint8Array> {
  const safeStart = Math.max(0, start);
  const safeEnd = Math.min(blob.size, end);
  if (safeEnd <= safeStart) return new Uint8Array(0);
  const buf = await blob.slice(safeStart, safeEnd).arrayBuffer();
  return new Uint8Array(buf);
}

function readUintBE(bytes: Uint8Array, offset: number, length: number): number {
  let value = 0;
  for (let i = 0; i < length; i += 1) {
    value = value * 256 + (bytes[offset + i] ?? 0);
  }
  return value;
}

function readFloatBE(bytes: Uint8Array, offset: number, length: number): number {
  const dv = new DataView(bytes.buffer, bytes.byteOffset + offset, length);
  if (length === 4) return dv.getFloat32(0, false);
  if (length === 8) return dv.getFloat64(0, false);
  return 0;
}

function decodeAscii(bytes: Uint8Array, start: number, end: number, trim = true): string {
  let out = '';
  for (let i = start; i < end; i += 1) {
    const c = bytes[i]!;
    if (c === 0) break;
    out += String.fromCharCode(c);
  }
  return trim ? out.trim() : out;
}

function decodeUtf8(bytes: Uint8Array, start: number, end: number): string {
  return new TextDecoder('utf-8', { fatal: false })
    .decode(bytes.subarray(start, end))
    .replace(/\0+$/g, '')
    .trim();
}

// ---------- Decoder Configuration Record Parsers ----------

function parseAvcC(bytes: Uint8Array): {
  profile?: string;
  bitDepth?: number;
  chromaFormat?: string;
  rfcCodec?: string;
} {
  if (bytes.length < 4) return {};
  const profileIdc = bytes[1]!;
  const profileCompat = bytes[2]!;
  const levelIdc = bytes[3]!;
  const hex = (n: number) => n.toString(16).toUpperCase().padStart(2, '0');
  const rfcCodec = `avc1.${hex(profileIdc)}${hex(profileCompat)}${hex(levelIdc)}`;

  const profileNames: Record<number, string> = {
    66: 'Baseline',
    77: 'Main',
    88: 'Extended',
    100: 'High',
    110: 'High 10',
    122: 'High 4:2:2',
    244: 'High 4:4:4',
  };
  let profile = profileNames[profileIdc] ?? `Profile ${profileIdc}`;
  let bitDepth = profileIdc === 110 ? 10 : 8;
  let chromaFormat = '4:2:0';

  // High profiles include chroma_format & bit_depth_luma_minus8 after SPS/PPS tables
  if (profileIdc === 100 || profileIdc === 110 || profileIdc === 122 || profileIdc === 244) {
    try {
      let pos = 5;
      const numSps = bytes[pos]! & 0x1f;
      pos += 1;
      for (let i = 0; i < numSps; i += 1) {
        const spsLen = (bytes[pos]! << 8) | bytes[pos + 1]!;
        pos += 2 + spsLen;
      }
      const numPps = bytes[pos]!;
      pos += 1;
      for (let i = 0; i < numPps; i += 1) {
        const ppsLen = (bytes[pos]! << 8) | bytes[pos + 1]!;
        pos += 2 + ppsLen;
      }
      if (pos + 2 < bytes.length) {
        const chromaIdc = bytes[pos]! & 0x03;
        const lumaMinus8 = bytes[pos + 1]! & 0x07;
        bitDepth = 8 + lumaMinus8;
        chromaFormat =
          chromaIdc === 1
            ? '4:2:0'
            : chromaIdc === 2
              ? '4:2:2'
              : chromaIdc === 3
                ? '4:4:4'
                : 'Monochrome';
        if (bitDepth === 10 && profileIdc === 100) profile = 'High 10';
      }
    } catch {
      // Keep inferred profileIdc values when extension bytes are absent
    }
  }

  return { profile, bitDepth, chromaFormat, rfcCodec };
}

function parseHvcC(bytes: Uint8Array): {
  profile?: string;
  bitDepth?: number;
  chromaFormat?: string;
  rfcCodec?: string;
} {
  if (bytes.length < 19) return {};
  const generalProfileSpace = (bytes[1]! >> 6) & 0x03;
  const generalTierFlag = (bytes[1]! >> 5) & 0x01;
  const generalProfileIdc = bytes[1]! & 0x1f;
  const compatFlags = readUintBE(bytes, 2, 4);
  const generalLevelIdc = bytes[12]!;
  const chromaIdc = bytes[16]! & 0x03;
  const lumaMinus8 = bytes[17]! & 0x07;
  const bitDepth = 8 + lumaMinus8;

  const profileMap: Record<number, string> = {
    1: 'Main',
    2: 'Main 10',
    3: 'Main Still Picture',
    4: 'Range Extensions',
  };
  const chromaMap: Record<number, string> = {
    0: 'Monochrome',
    1: '4:2:0',
    2: '4:2:2',
    3: '4:4:4',
  };

  const spacePrefix = ['', 'A', 'B', 'C'][generalProfileSpace] ?? '';
  const tierChar = generalTierFlag === 1 ? 'H' : 'L';
  // Standard reversed-bit compat hex or fallback 6
  const compatHex = (compatFlags >>> 0).toString(16).toUpperCase();
  const rfcCodec = `hvc1.${spacePrefix}${generalProfileIdc}.${compatHex}.${tierChar}${generalLevelIdc}.B0`;

  return {
    profile: profileMap[generalProfileIdc] ?? `Profile ${generalProfileIdc}`,
    bitDepth,
    chromaFormat: chromaMap[chromaIdc] ?? '4:2:0',
    rfcCodec,
  };
}

function parseAv1C(bytes: Uint8Array): {
  profile?: string;
  bitDepth?: number;
  chromaFormat?: string;
  rfcCodec?: string;
} {
  if (bytes.length < 4) return {};
  const seqProfile = (bytes[1]! >> 5) & 0x07;
  const seqLevelIdx = bytes[1]! & 0x1f;
  const seqTier = (bytes[2]! >> 7) & 0x01;
  const highBitDepth = (bytes[2]! >> 6) & 0x01;
  const twelveBit = (bytes[2]! >> 5) & 0x01;
  const monochrome = (bytes[2]! >> 4) & 0x01;
  const subX = (bytes[2]! >> 3) & 0x01;
  const subY = (bytes[2]! >> 2) & 0x01;

  const bitDepth = twelveBit ? 12 : highBitDepth ? 10 : 8;
  const profileNames: Record<number, string> = { 0: 'Main', 1: 'High', 2: 'Professional' };
  const chromaFormat = monochrome
    ? 'Monochrome'
    : subX === 1 && subY === 1
      ? '4:2:0'
      : subX === 1
        ? '4:2:2'
        : '4:4:4';

  const rfcCodec = `av01.${seqProfile}.${String(seqLevelIdx).padStart(2, '0')}${
    seqTier ? 'H' : 'M'
  }.${String(bitDepth).padStart(2, '0')}`;

  return {
    profile: profileNames[seqProfile] ?? `Profile ${seqProfile}`,
    bitDepth,
    chromaFormat,
    rfcCodec,
  };
}

// ---------- EBML / Matroska / WebM Parser ----------

interface EbmlHeaderRead {
  id: number;
  size: number;
  headerSize: number;
  unknownSize: boolean;
}

function readEbmlElementHeader(bytes: Uint8Array, offset: number): EbmlHeaderRead | null {
  if (offset >= bytes.length) return null;
  const first = bytes[offset]!;
  if (first === 0) return null;

  let idLen = 1;
  let mask = 0x80;
  while (idLen <= 4 && (first & mask) === 0) {
    idLen += 1;
    mask >>= 1;
  }
  if (idLen > 4 || offset + idLen >= bytes.length) return null;

  let id = 0;
  for (let i = 0; i < idLen; i += 1) {
    id = id * 256 + bytes[offset + i]!;
  }

  const sizeFirst = bytes[offset + idLen]!;
  if (sizeFirst === 0) return null;
  let sizeLen = 1;
  let sizeMask = 0x80;
  while (sizeLen <= 8 && (sizeFirst & sizeMask) === 0) {
    sizeLen += 1;
    sizeMask >>= 1;
  }
  if (sizeLen > 8 || offset + idLen + sizeLen > bytes.length) return null;

  let size = sizeFirst & (sizeMask - 1);
  let allOnes = size === sizeMask - 1;
  for (let i = 1; i < sizeLen; i += 1) {
    const b = bytes[offset + idLen + i]!;
    size = size * 256 + b;
    if (b !== 0xff) allOnes = false;
  }

  return {
    id,
    size,
    headerSize: idLen + sizeLen,
    unknownSize: allOnes,
  };
}

function parseEbmlChildren(
  bytes: Uint8Array,
  start: number,
  end: number,
  visitor: (id: number, dataStart: number, dataEnd: number) => void,
): void {
  let pos = start;
  const limit = Math.min(end, bytes.length);
  while (pos < limit) {
    const el = readEbmlElementHeader(bytes, pos);
    if (!el) break;
    const dataStart = pos + el.headerSize;
    const dataEnd = el.unknownSize ? limit : Math.min(limit, dataStart + el.size);
    if (dataStart > limit) break;
    visitor(el.id, dataStart, dataEnd);
    if (el.unknownSize || dataEnd <= pos) break;
    pos = dataEnd;
  }
}

function parseMkvInfo(bytes: Uint8Array, start: number, end: number): number | undefined {
  let timecodeScale = 1_000_000;
  let durationRaw = 0;

  parseEbmlChildren(bytes, start, end, (id, dStart, dEnd) => {
    const len = dEnd - dStart;
    if (id === 0x2ad7b1 && len > 0 && len <= 8) {
      timecodeScale = readUintBE(bytes, dStart, len);
    } else if (id === 0x4489 && (len === 4 || len === 8)) {
      durationRaw = readFloatBE(bytes, dStart, len);
    }
  });

  if (durationRaw > 0 && timecodeScale > 0) {
    return (durationRaw * timecodeScale) / 1_000_000_000;
  }
  return undefined;
}

function parseMkvTracks(
  bytes: Uint8Array,
  start: number,
  end: number,
  result: InspectedMediaInfo,
): void {
  let audioIndex = 0;
  let subtitleIndex = 0;

  parseEbmlChildren(bytes, start, end, (entryId, eStart, eEnd) => {
    if (entryId !== 0xae) return; // TrackEntry

    let trackType = 0;
    let codecId = '';
    let language: string | undefined;
    let label: string | undefined;
    let defaultDurationNs = 0;
    let codecPrivate: Uint8Array | null = null;
    let pixelWidth = 0;
    let pixelHeight = 0;
    let bitsPerChannel = 0;
    let transferCharacteristics = 0;
    let chromaHorz: number | undefined;
    let chromaVert: number | undefined;
    let audioChannels: number | undefined;

    parseEbmlChildren(bytes, eStart, eEnd, (id, dStart, dEnd) => {
      const len = dEnd - dStart;
      if (id === 0x83 && len > 0) {
        trackType = readUintBE(bytes, dStart, len);
      } else if (id === 0x86) {
        codecId = decodeAscii(bytes, dStart, dEnd);
      } else if (id === 0x22b59c) {
        language = decodeAscii(bytes, dStart, dEnd);
      } else if (id === 0x22b59d) {
        language = decodeAscii(bytes, dStart, dEnd);
      } else if (id === 0x536e) {
        label = decodeUtf8(bytes, dStart, dEnd);
      } else if (id === 0x23e383 && len > 0 && len <= 8) {
        defaultDurationNs = readUintBE(bytes, dStart, len);
      } else if (id === 0x63a2 && len > 0) {
        codecPrivate = bytes.subarray(dStart, dEnd);
      } else if (id === 0xe0) {
        // Video settings
        parseEbmlChildren(bytes, dStart, dEnd, (vidId, vStart, vEnd) => {
          const vLen = vEnd - vStart;
          if (vidId === 0xb0 && vLen > 0) pixelWidth = readUintBE(bytes, vStart, vLen);
          else if (vidId === 0xba && vLen > 0) pixelHeight = readUintBE(bytes, vStart, vLen);
          else if (vidId === 0x55b0) {
            // Colour
            parseEbmlChildren(bytes, vStart, vEnd, (cId, cStart, cEnd) => {
              const cLen = cEnd - cStart;
              if (cId === 0x55b2 && cLen > 0) bitsPerChannel = readUintBE(bytes, cStart, cLen);
              else if (cId === 0x55ba && cLen > 0) {
                transferCharacteristics = readUintBE(bytes, cStart, cLen);
              } else if (cId === 0x55b3 && cLen > 0) {
                chromaHorz = readUintBE(bytes, cStart, cLen);
              } else if (cId === 0x55b4 && cLen > 0) {
                chromaVert = readUintBE(bytes, cStart, cLen);
              }
            });
          }
        });
      } else if (id === 0xe1) {
        // Audio settings
        parseEbmlChildren(bytes, dStart, dEnd, (audId, aStart, aEnd) => {
          const aLen = aEnd - aStart;
          if (audId === 0x9f && aLen > 0) audioChannels = readUintBE(bytes, aStart, aLen);
        });
      }
    });

    if (trackType === 1) {
      // Populate primary video track if not yet set
      if (!result.videoCodec) {
        const mapped = KNOWN_MKV_VIDEO_CODECS[codecId];
        result.rawVideoCodecId = codecId || undefined;
        result.videoCodec = mapped?.label ?? (codecId || 'Unknown');
        if (pixelWidth > 0 && pixelHeight > 0) {
          result.width = pixelWidth;
          result.height = pixelHeight;
        }
        if (defaultDurationNs > 0) {
          result.frameRate = Number((1_000_000_000 / defaultDurationNs).toFixed(2));
        }

        if (codecPrivate) {
          if (codecId === 'V_MPEG4/ISO/AVC') {
            const avc = parseAvcC(codecPrivate);
            result.videoProfile = avc.profile;
            result.bitDepth = avc.bitDepth;
            result.chromaFormat = avc.chromaFormat;
            result.rfcVideoCodec = avc.rfcCodec;
          } else if (codecId === 'V_MPEGH/ISO/HEVC') {
            const hevc = parseHvcC(codecPrivate);
            result.videoProfile = hevc.profile;
            result.bitDepth = hevc.bitDepth;
            result.chromaFormat = hevc.chromaFormat;
            result.rfcVideoCodec = hevc.rfcCodec;
          } else if (codecId === 'V_AV1') {
            const av1 = parseAv1C(codecPrivate);
            result.videoProfile = av1.profile;
            result.bitDepth = av1.bitDepth;
            result.chromaFormat = av1.chromaFormat;
            result.rfcVideoCodec = av1.rfcCodec;
          }
        }

        if (!result.rfcVideoCodec && mapped?.rfcPrefix) {
          result.rfcVideoCodec = mapped.rfcPrefix;
        }
        if (bitsPerChannel > 0 && !result.bitDepth) {
          result.bitDepth = bitsPerChannel;
        }
        if (!result.chromaFormat && chromaHorz !== undefined && chromaVert !== undefined) {
          if (chromaHorz === 1 && chromaVert === 1) result.chromaFormat = '4:2:0';
          else if (chromaHorz === 1 && chromaVert === 0) result.chromaFormat = '4:2:2';
          else if (chromaHorz === 0 && chromaVert === 0) result.chromaFormat = '4:4:4';
        }
        if (transferCharacteristics === 16) {
          result.hdrFormat = 'HDR10 / PQ';
        } else if (transferCharacteristics === 18) {
          result.hdrFormat = 'HLG';
        } else if (transferCharacteristics === 1 || transferCharacteristics === 6) {
          result.hdrFormat = 'SDR';
        }
      }
    } else if (trackType === 2) {
      const mapped = KNOWN_MKV_AUDIO_CODECS[codecId];
      const codecLabel = mapped?.label ?? (codecId || 'Unknown');
      result.audioTracks.push({
        index: audioIndex,
        codec: codecLabel,
        rawCodecId: codecId || undefined,
        language: language || 'und',
        label: label || undefined,
        channels: audioChannels,
        decodable: 'unknown',
      });
      if (audioIndex === 0) {
        result.audioCodec = codecLabel;
        result.rawAudioCodecId = codecId || undefined;
        result.rfcAudioCodec = mapped?.rfc;
      }
      audioIndex += 1;
    } else if (trackType === 17) {
      const subLabel = KNOWN_MKV_SUBTITLE_CODECS[codecId] ?? (codecId || 'Unknown');
      result.subtitleTracks.push({
        index: subtitleIndex,
        codec: subLabel,
        rawCodecId: codecId || undefined,
        language: language || 'und',
        label: label || undefined,
      });
      subtitleIndex += 1;
    }
  });
}

async function inspectEbmlContainer(
  file: Blob,
  headBytes: Uint8Array,
  result: InspectedMediaInfo,
): Promise<void> {
  // Parse EBML header first
  const ebmlHeader = readEbmlElementHeader(headBytes, 0);
  if (!ebmlHeader) return;
  let docType = 'matroska';
  const ebmlEnd = ebmlHeader.headerSize + ebmlHeader.size;
  parseEbmlChildren(headBytes, ebmlHeader.headerSize, ebmlEnd, (id, dStart, dEnd) => {
    if (id === 0x4282) {
      docType = decodeAscii(headBytes, dStart, dEnd).toLowerCase() || 'matroska';
    }
  });

  result.container = docType === 'webm' ? 'webm' : 'matroska';
  result.mimeHint = docType === 'webm' ? 'video/webm' : 'video/x-matroska';

  // Read first 1 MB to parse Segment top-level children before Cluster
  const initialSlice = await readSlice(file, 0, Math.min(file.size, 1024 * 1024));
  const segPos = ebmlEnd;
  const segHeader = readEbmlElementHeader(initialSlice, segPos);
  if (!segHeader || segHeader.id !== 0x18538067) return;

  const segmentDataStart = segPos + segHeader.headerSize;
  const seekPositions: { infoOffset?: number; tracksOffset?: number } = {};
  let foundInfo = false;
  let foundTracks = false;

  let pos = segmentDataStart;
  while (pos < initialSlice.length) {
    const el = readEbmlElementHeader(initialSlice, pos);
    if (!el) break;
    const dataStart = pos + el.headerSize;
    const dataEnd = el.unknownSize ? initialSlice.length : dataStart + el.size;

    // Stop sequential scan cleanly once Cluster begins
    if (el.id === 0x1f43b675) break;

    if (el.id === 0x114d9b74 && dataEnd <= initialSlice.length) {
      // SeekHead: collect relative positions of Info and Tracks in case they sit at EOF
      parseEbmlChildren(initialSlice, dataStart, dataEnd, (sId, sStart, sEnd) => {
        if (sId !== 0x4dbb) return;
        let seekId = 0;
        let seekPos = -1;
        parseEbmlChildren(initialSlice, sStart, sEnd, (fId, fStart, fEnd) => {
          const len = fEnd - fStart;
          if (fId === 0x53ab && len > 0 && len <= 4) seekId = readUintBE(initialSlice, fStart, len);
          else if (fId === 0x53ac && len > 0 && len <= 8) {
            seekPos = readUintBE(initialSlice, fStart, len);
          }
        });
        if (seekId === 0x1549a966 && seekPos >= 0) seekPositions.infoOffset = seekPos;
        if (seekId === 0x1654ae6b && seekPos >= 0) seekPositions.tracksOffset = seekPos;
      });
    } else if (el.id === 0x1549a966 && dataEnd <= initialSlice.length) {
      const dur = parseMkvInfo(initialSlice, dataStart, dataEnd);
      if (dur !== undefined) result.durationSec = dur;
      foundInfo = true;
    } else if (el.id === 0x1654ae6b && dataEnd <= initialSlice.length) {
      parseMkvTracks(initialSlice, dataStart, dataEnd, result);
      foundTracks = true;
    }

    if (el.unknownSize || dataEnd <= pos) break;
    pos = dataEnd;
  }

  // Follow SeekHead pointers if Info or Tracks sat beyond the first 1 MB (common in large MKVs)
  if (!foundInfo && seekPositions.infoOffset !== undefined) {
    const abs = segmentDataStart + seekPositions.infoOffset;
    const chunk = await readSlice(file, abs, abs + 128 * 1024);
    const el = readEbmlElementHeader(chunk, 0);
    if (el && el.id === 0x1549a966) {
      const dur = parseMkvInfo(
        chunk,
        el.headerSize,
        Math.min(chunk.length, el.headerSize + el.size),
      );
      if (dur !== undefined) result.durationSec = dur;
    }
  }

  if (!foundTracks && seekPositions.tracksOffset !== undefined) {
    const abs = segmentDataStart + seekPositions.tracksOffset;
    const chunk = await readSlice(file, abs, abs + 512 * 1024);
    const el = readEbmlElementHeader(chunk, 0);
    if (el && el.id === 0x1654ae6b) {
      parseMkvTracks(
        chunk,
        el.headerSize,
        Math.min(chunk.length, el.headerSize + el.size),
        result,
      );
      foundTracks = true;
    }
  }

  // Last-resort tail scan (bounded 512 KB) if Tracks wasn't referenced by SeekHead
  if (!foundTracks && file.size > initialSlice.length) {
    const tailStart = Math.max(initialSlice.length, file.size - 512 * 1024);
    const tail = await readSlice(file, tailStart, file.size);
    for (let i = 0; i < tail.length - 12; i += 1) {
      if (
        tail[i] === 0x16 &&
        tail[i + 1] === 0x54 &&
        tail[i + 2] === 0xae &&
        tail[i + 3] === 0x6b
      ) {
        const el = readEbmlElementHeader(tail, i);
        if (el && el.size > 0 && el.size < 512 * 1024 && i + el.headerSize + el.size <= tail.length) {
          parseMkvTracks(tail, i + el.headerSize, i + el.headerSize + el.size, result);
          break;
        }
      }
    }
  }
}

// ---------- ISO-BMFF / MP4 / MOV Parser ----------

function readIsoLanguage(code: number): string {
  if (code <= 0) return 'und';
  const c1 = ((code >> 10) & 0x1f) + 0x60;
  const c2 = ((code >> 5) & 0x1f) + 0x60;
  const c3 = (code & 0x1f) + 0x60;
  return String.fromCharCode(c1, c2, c3);
}

function walkIsoBoxes(
  bytes: Uint8Array,
  start: number,
  end: number,
  visitor: (type: string, dataStart: number, dataEnd: number, boxEnd: number) => void,
): void {
  let pos = start;
  const limit = Math.min(end, bytes.length);
  while (pos + 8 <= limit) {
    let size = readUintBE(bytes, pos, 4);
    const type = decodeAscii(bytes, pos + 4, pos + 8);
    let headerSize = 8;
    if (size === 1 && pos + 16 <= limit) {
      size = readUintBE(bytes, pos + 8, 8);
      headerSize = 16;
    } else if (size === 0) {
      size = limit - pos;
    }
    if (size < headerSize) break;
    const boxEnd = Math.min(limit, pos + size);
    visitor(type, pos + headerSize, boxEnd, boxEnd);
    pos = boxEnd;
  }
}

function parseMoovBytes(moov: Uint8Array, result: InspectedMediaInfo): void {
  let audioIndex = 0;
  let subtitleIndex = 0;

  walkIsoBoxes(moov, 0, moov.length, (type, start, end) => {
    if (type === 'mvhd' && end - start >= 24) {
      const version = moov[start]!;
      const timescale =
        version === 1 ? readUintBE(moov, start + 20, 4) : readUintBE(moov, start + 12, 4);
      const duration =
        version === 1 ? readUintBE(moov, start + 24, 8) : readUintBE(moov, start + 16, 4);
      if (timescale > 0 && duration > 0) {
        result.durationSec = duration / timescale;
      }
    } else if (type === 'trak') {
      let handlerType = '';
      let language = 'und';
      let trackWidth = 0;
      let trackHeight = 0;
      const scanTrak = (
        s: number,
        e: number,
      ): Uint8Array | null => {
        let foundStsd: Uint8Array | null = null;
        walkIsoBoxes(moov, s, e, (bType, bStart, bEnd) => {
          if (bType === 'tkhd' && bEnd - bStart >= 84) {
            const version = moov[bStart]!;
            const wOffset = version === 1 ? bStart + 88 : bStart + 76;
            if (wOffset + 8 <= bEnd) {
              trackWidth = readUintBE(moov, wOffset, 2);
              trackHeight = readUintBE(moov, wOffset + 4, 2);
            }
          } else if (bType === 'mdia' || bType === 'minf' || bType === 'stbl') {
            const nested = scanTrak(bStart, bEnd);
            if (nested) foundStsd = nested;
          } else if (bType === 'mdhd' && bEnd - bStart >= 24) {
            const version = moov[bStart]!;
            const langOffset = version === 1 ? bStart + 32 : bStart + 20;
            if (langOffset + 2 <= bEnd) {
              language = readIsoLanguage(readUintBE(moov, langOffset, 2));
            }
          } else if (bType === 'hdlr' && bEnd - bStart >= 12) {
            handlerType = decodeAscii(moov, bStart + 8, bStart + 12);
          } else if (bType === 'stsd' && bEnd - bStart >= 16) {
            foundStsd = moov.subarray(bStart + 8, bEnd);
          }
        });
        return foundStsd;
      };

      const stsd = scanTrak(start, end);
      if (!stsd) return;

      walkIsoBoxes(stsd, 0, stsd.length, (codecTag, cStart, cEnd) => {
        if (handlerType === 'vide' && !result.videoCodec) {
          result.rawVideoCodecId = codecTag;
          result.videoCodec = KNOWN_ISOBMFF_VIDEO[codecTag] ?? codecTag;
          if (cEnd - cStart >= 70) {
            const w = readUintBE(stsd, cStart + 24, 2);
            const h = readUintBE(stsd, cStart + 26, 2);
            result.width = w > 0 ? w : trackWidth || undefined;
            result.height = h > 0 ? h : trackHeight || undefined;
          }
          // Sample entry children start after 78 bytes of VisualSampleEntry header
          if (cEnd - cStart > 78) {
            walkIsoBoxes(stsd, cStart + 78, cEnd, (extType, xStart, xEnd) => {
              const ext = stsd.subarray(xStart, xEnd);
              if (extType === 'avcC') {
                const avc = parseAvcC(ext);
                result.videoProfile = avc.profile;
                result.bitDepth = avc.bitDepth;
                result.chromaFormat = avc.chromaFormat;
                result.rfcVideoCodec = avc.rfcCodec;
              } else if (extType === 'hvcC') {
                const hevc = parseHvcC(ext);
                result.videoProfile = hevc.profile;
                result.bitDepth = hevc.bitDepth;
                result.chromaFormat = hevc.chromaFormat;
                result.rfcVideoCodec = hevc.rfcCodec;
              } else if (extType === 'av1C') {
                const av1 = parseAv1C(ext);
                result.videoProfile = av1.profile;
                result.bitDepth = av1.bitDepth;
                result.chromaFormat = av1.chromaFormat;
                result.rfcVideoCodec = av1.rfcCodec;
              } else if (extType === 'colr' && ext.length >= 10) {
                const colorType = decodeAscii(ext, 0, 4);
                if (colorType === 'nclx' || colorType === 'nclc') {
                  const transfer = readUintBE(ext, 6, 2);
                  if (transfer === 16) result.hdrFormat = 'HDR10 / PQ';
                  else if (transfer === 18) result.hdrFormat = 'HLG';
                  else if (transfer === 1 || transfer === 6) result.hdrFormat = 'SDR';
                }
              }
            });
          }
        } else if (handlerType === 'soun') {
          const mapped = KNOWN_ISOBMFF_AUDIO[codecTag];
          const label = mapped?.label ?? codecTag;
          const channels =
            cEnd - cStart >= 18 ? readUintBE(stsd, cStart + 16, 2) : undefined;
          result.audioTracks.push({
            index: audioIndex,
            codec: label,
            rawCodecId: codecTag,
            language,
            channels: channels && channels > 0 && channels <= 32 ? channels : undefined,
            decodable: 'unknown',
          });
          if (audioIndex === 0) {
            result.audioCodec = label;
            result.rawAudioCodecId = codecTag;
            result.rfcAudioCodec = mapped?.rfc ?? codecTag;
          }
          audioIndex += 1;
        } else if (handlerType === 'sbtl' || handlerType === 'text') {
          result.subtitleTracks.push({
            index: subtitleIndex,
            codec: codecTag === 'tx3g' ? 'Timed Text (tx3g)' : codecTag,
            rawCodecId: codecTag,
            language,
          });
          subtitleIndex += 1;
        }
      });
    }
  });
}

async function inspectIsoBmffContainer(
  file: Blob,
  headBytes: Uint8Array,
  result: InspectedMediaInfo,
): Promise<void> {
  const majorBrand = decodeAscii(headBytes, 8, 12, false);
  result.container = majorBrand === 'qt  ' ? 'quicktime' : 'mp4';
  result.mimeHint = majorBrand === 'qt  ' ? 'video/quicktime' : 'video/mp4';

  // Walk top-level boxes via 16-byte header reads so multi-GB mdat is skipped cleanly
  let offset = 0;
  for (let iter = 0; iter < 64 && offset + 8 <= file.size; iter += 1) {
    const hdr = await readSlice(file, offset, offset + 16);
    if (hdr.length < 8) break;

    let size = readUintBE(hdr, 0, 4);
    const type = decodeAscii(hdr, 4, 8);
    let headerSize = 8;
    if (size === 1 && hdr.length >= 16) {
      size = readUintBE(hdr, 8, 8);
      headerSize = 16;
    } else if (size === 0) {
      size = file.size - offset;
    }
    if (size < headerSize) break;

    if (type === 'moov') {
      const moovLen = Math.min(size - headerSize, 8 * 1024 * 1024);
      const moovBytes = await readSlice(
        file,
        offset + headerSize,
        offset + headerSize + moovLen,
      );
      parseMoovBytes(moovBytes, result);
      break;
    }

    offset += size;
  }
}

export async function inspectMediaBlob(
  file: Blob,
  fileName?: string,
): Promise<InspectedMediaInfo> {
  const result: InspectedMediaInfo = {
    container: 'unknown',
    mimeHint: null,
    audioTracks: [],
    subtitleTracks: [],
    warnings: [],
  };

  if (file.size < 16) {
    result.warnings.push('File is too small to contain valid media container headers.');
    return result;
  }

  const head = await readSlice(file, 0, 4096);

  // EBML (Matroska / WebM)
  if (head[0] === 0x1a && head[1] === 0x45 && head[2] === 0xdf && head[3] === 0xa3) {
    await inspectEbmlContainer(file, head, result);
    return result;
  }

  // ISO-BMFF (MP4 / M4V / MOV)
  if (head.length >= 12 && decodeAscii(head, 4, 8) === 'ftyp') {
    await inspectIsoBmffContainer(file, head, result);
    return result;
  }

  // RIFF AVI
  if (
    head.length >= 12 &&
    decodeAscii(head, 0, 4, false) === 'RIFF' &&
    decodeAscii(head, 8, 12, false) === 'AVI '
  ) {
    result.container = 'avi';
    result.mimeHint = 'video/x-msvideo';
    result.warnings.push('AVI container detected; most browsers cannot decode AVI natively.');
    return result;
  }

  // FLV
  if (head.length >= 4 && decodeAscii(head, 0, 3) === 'FLV') {
    result.container = 'flv';
    result.mimeHint = 'video/x-flv';
    result.warnings.push('FLV container detected; browsers do not natively decode Flash Video.');
    return result;
  }

  // MPEG-TS (188-byte sync packets)
  if (head.length >= 377 && head[0] === 0x47 && head[188] === 0x47 && head[376] === 0x47) {
    result.container = 'mpegts';
    result.mimeHint = 'video/mp2t';
    result.warnings.push('MPEG Transport Stream detected; native browser support is limited.');
    return result;
  }

  // Fallback to extension hint only as a last resort, never fabricating codecs
  const lower = (fileName ?? '').toLowerCase();
  if (lower.endsWith('.mkv')) result.container = 'matroska';
  else if (lower.endsWith('.webm')) result.container = 'webm';
  else if (lower.endsWith('.mp4') || lower.endsWith('.m4v')) result.container = 'mp4';
  else if (lower.endsWith('.mov')) result.container = 'quicktime';

  return result;
}

export function inspectMediaFileInWorker(file: File): Promise<InspectedMediaInfo> {
  if (typeof Worker === 'undefined') {
    return inspectMediaBlob(file, file.name);
  }

  return new Promise<InspectedMediaInfo>((resolve) => {
    let settled = false;
    const worker = new Worker(
      new URL('../../workers/mediaInspect.worker.ts', import.meta.url),
      { type: 'module' },
    );

    const timer = globalThis.setTimeout(() => {
      if (settled) return;
      settled = true;
      worker.terminate();
      void inspectMediaBlob(file, file.name).then(resolve);
    }, 6000);

    worker.onmessage = (
      ev: MessageEvent<{ ok: boolean; info?: InspectedMediaInfo }>,
    ) => {
      if (settled) return;
      settled = true;
      globalThis.clearTimeout(timer);
      worker.terminate();
      if (ev.data.ok && ev.data.info) {
        resolve(ev.data.info);
      } else {
        void inspectMediaBlob(file, file.name).then(resolve);
      }
    };

    worker.onerror = () => {
      if (settled) return;
      settled = true;
      globalThis.clearTimeout(timer);
      worker.terminate();
      void inspectMediaBlob(file, file.name).then(resolve);
    };

    worker.postMessage({ file });
  });
}
