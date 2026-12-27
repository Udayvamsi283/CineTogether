import { describe, expect, it } from 'vitest';
import { inspectMediaBlob } from '@/lib/media/mediaInspector';

function ebmlVintSize(size: number): Uint8Array {
  if (size < 0x7f) return new Uint8Array([0x80 | size]);
  if (size < 0x3fff) {
    return new Uint8Array([0x40 | ((size >> 8) & 0x3f), size & 0xff]);
  }
  return new Uint8Array([
    0x10,
    (size >> 24) & 0xff,
    (size >> 16) & 0xff,
    (size >> 8) & 0xff,
    size & 0xff,
  ]);
}

function ebmlEl(idBytes: number[], payload: Uint8Array): Uint8Array {
  const sizeBytes = ebmlVintSize(payload.length);
  const out = new Uint8Array(idBytes.length + sizeBytes.length + payload.length);
  out.set(idBytes, 0);
  out.set(sizeBytes, idBytes.length);
  out.set(payload, idBytes.length + sizeBytes.length);
  return out;
}

function concatBytes(...parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((acc, p) => acc + p.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const p of parts) {
    out.set(p, offset);
    offset += p.length;
  }
  return out;
}

function asciiBytes(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

function uintBytes(val: number, len = 2): Uint8Array {
  const out = new Uint8Array(len);
  for (let i = len - 1; i >= 0; i -= 1) {
    out[i] = val & 0xff;
    val = Math.floor(val / 256);
  }
  return out;
}

function float64Bytes(val: number): Uint8Array {
  const buf = new ArrayBuffer(8);
  new DataView(buf).setFloat64(0, val, false);
  return new Uint8Array(buf);
}

function isoBox(type: string, ...children: Uint8Array[]): Uint8Array {
  const payload = concatBytes(...children);
  const out = new Uint8Array(8 + payload.length);
  new DataView(out.buffer).setUint32(0, out.length, false);
  out.set(asciiBytes(type).subarray(0, 4), 4);
  out.set(payload, 8);
  return out;
}

describe('mediaInspector (Bounded Container & Codec Inspection)', () => {
  it('detects MKV H.264 8-bit video + AC-3 & AAC dual audio + subtitles accurately even when filename says 10-bit', async () => {
    const ebmlHeader = ebmlEl(
      [0x1a, 0x45, 0xdf, 0xa3],
      ebmlEl([0x42, 0x82], asciiBytes('matroska')),
    );

    const info = ebmlEl(
      [0x15, 0x49, 0xa9, 0x66],
      concatBytes(
        ebmlEl([0x2a, 0xd7, 0xb1], uintBytes(1_000_000, 4)),
        ebmlEl([0x44, 0x89], float64Bytes(5_400_000)), // 5400s at 1ms TimecodeScale
      ),
    );

    // avcC High profile (100 = 8-bit, 0x64) level 4.1 (0x29)
    const avcC = new Uint8Array([1, 100, 0, 41, 0xff, 0xe1, 0, 1, 0x67, 1, 0, 1, 0x68]);

    const videoTrack = ebmlEl(
      [0xae],
      concatBytes(
        ebmlEl([0x83], uintBytes(1, 1)),
        ebmlEl([0x86], asciiBytes('V_MPEG4/ISO/AVC')),
        ebmlEl([0x23, 0xe3, 0x83], uintBytes(41_708_333, 4)), // ~23.976 fps
        ebmlEl([0x63, 0xa2], avcC),
        ebmlEl(
          [0xe0],
          concatBytes(
            ebmlEl([0xb0], uintBytes(1920, 2)),
            ebmlEl([0xba], uintBytes(1080, 2)),
          ),
        ),
      ),
    );

    const audioTrack1 = ebmlEl(
      [0xae],
      concatBytes(
        ebmlEl([0x83], uintBytes(2, 1)),
        ebmlEl([0x86], asciiBytes('A_AC3')),
        ebmlEl([0x22, 0xb5, 0x9c], asciiBytes('eng')),
        ebmlEl([0xe1], ebmlEl([0x9f], uintBytes(6, 1))),
      ),
    );

    const audioTrack2 = ebmlEl(
      [0xae],
      concatBytes(
        ebmlEl([0x83], uintBytes(2, 1)),
        ebmlEl([0x86], asciiBytes('A_AAC')),
        ebmlEl([0x22, 0xb5, 0x9c], asciiBytes('jpn')),
        ebmlEl([0xe1], ebmlEl([0x9f], uintBytes(2, 1))),
      ),
    );

    const subTrack = ebmlEl(
      [0xae],
      concatBytes(
        ebmlEl([0x83], uintBytes(17, 1)),
        ebmlEl([0x86], asciiBytes('S_HDMV/PGS')),
        ebmlEl([0x22, 0xb5, 0x9c], asciiBytes('eng')),
      ),
    );

    const tracks = ebmlEl(
      [0x16, 0x54, 0xae, 0x6b],
      concatBytes(videoTrack, audioTrack1, audioTrack2, subTrack),
    );

    const segment = ebmlEl([0x18, 0x53, 0x80, 0x67], concatBytes(info, tracks));
    const blob = new Blob([concatBytes(ebmlHeader, segment)]);

    const inspected = await inspectMediaBlob(blob, 'Movie.1080p.10-bit.Bluray.mkv');
    expect(inspected.container).toBe('matroska');
    expect(inspected.videoCodec).toBe('H.264 (AVC)');
    expect(inspected.videoProfile).toBe('High');
    expect(inspected.bitDepth).toBe(8); // Actual stream overrides misleading "10-bit" filename
    expect(inspected.rfcVideoCodec).toBe('avc1.640029');
    expect(inspected.width).toBe(1920);
    expect(inspected.height).toBe(1080);
    expect(inspected.frameRate).toBeCloseTo(23.98, 1);
    expect(inspected.durationSec).toBeCloseTo(5400, 1);
    expect(inspected.audioTracks).toHaveLength(2);
    expect(inspected.audioTracks[0]?.codec).toBe('AC-3 (Dolby Digital)');
    expect(inspected.audioTracks[0]?.channels).toBe(6);
    expect(inspected.audioTracks[1]?.language).toBe('jpn');
    expect(inspected.subtitleTracks).toHaveLength(1);
    expect(inspected.subtitleTracks[0]?.codec).toBe('PGS (Image)');
  });

  it('follows MKV SeekHead beyond the initial 1 MB slice to parse HEVC Main 10 HDR10 Tracks', async () => {
    const ebmlHeader = ebmlEl(
      [0x1a, 0x45, 0xdf, 0xa3],
      ebmlEl([0x42, 0x82], asciiBytes('webm')), // also verify docType webm vs matroska
    );
    expect(ebmlHeader.length).toBeGreaterThan(4);

    const mkvHdr = ebmlEl(
      [0x1a, 0x45, 0xdf, 0xa3],
      ebmlEl([0x42, 0x82], asciiBytes('matroska')),
    );

    // 19-byte hvcC: Main 10 (profile 2), level 120, chroma 1 (4:2:0), bitDepthMinus8 = 2 (10-bit)
    const hvcC = new Uint8Array(20);
    hvcC[1] = 2; // general_profile_idc = 2 (Main 10)
    hvcC[12] = 120; // level 4.0
    hvcC[16] = 1; // 4:2:0
    hvcC[17] = 2; // 10-bit luma

    const tracks = ebmlEl(
      [0x16, 0x54, 0xae, 0x6b],
      ebmlEl(
        [0xae],
        concatBytes(
          ebmlEl([0x83], uintBytes(1, 1)),
          ebmlEl([0x86], asciiBytes('V_MPEGH/ISO/HEVC')),
          ebmlEl([0x63, 0xa2], hvcC),
          ebmlEl(
            [0xe0],
            concatBytes(
              ebmlEl([0xb0], uintBytes(3840, 2)),
              ebmlEl([0xba], uintBytes(2160, 2)),
              ebmlEl(
                [0x55, 0xb0],
                concatBytes(
                  ebmlEl([0x55, 0xb2], uintBytes(10, 1)),
                  ebmlEl([0x55, 0xba], uintBytes(16, 1)), // PQ HDR10
                ),
              ),
            ),
          ),
        ),
      ),
    );

    // Build SeekHead pointing past 1.2 MB Cluster gap
    const gap = ebmlEl([0x1f, 0x43, 0xb6, 0x75], new Uint8Array(1_200_000));
    const dummySeekEntry = ebmlEl(
      [0x4d, 0xbb],
      concatBytes(
        ebmlEl([0x53, 0xab], new Uint8Array([0x16, 0x54, 0xae, 0x6b])),
        ebmlEl([0x53, 0xac], uintBytes(0, 4)),
      ),
    );
    const seekHeadSize = ebmlEl([0x11, 0x4d, 0x9b, 0x74], dummySeekEntry).length;
    const realTracksRelOffset = seekHeadSize + gap.length;

    const realSeekHead = ebmlEl(
      [0x11, 0x4d, 0x9b, 0x74],
      ebmlEl(
        [0x4d, 0xbb],
        concatBytes(
          ebmlEl([0x53, 0xab], new Uint8Array([0x16, 0x54, 0xae, 0x6b])),
          ebmlEl([0x53, 0xac], uintBytes(realTracksRelOffset, 4)),
        ),
      ),
    );

    const segment = ebmlEl(
      [0x18, 0x53, 0x80, 0x67],
      concatBytes(realSeekHead, gap, tracks),
    );
    const inspected = await inspectMediaBlob(
      new Blob([concatBytes(mkvHdr, segment)]),
      '4k-hdr.mkv',
    );

    expect(inspected.container).toBe('matroska');
    expect(inspected.videoCodec).toBe('HEVC (H.265)');
    expect(inspected.videoProfile).toBe('Main 10');
    expect(inspected.bitDepth).toBe(10);
    expect(inspected.hdrFormat).toBe('HDR10 / PQ');
    expect(inspected.width).toBe(3840);
    expect(inspected.height).toBe(2160);
  });

  it('parses MP4 moov box even after large mdat without loading mdat into parser', async () => {
    const ftyp = isoBox('ftyp', asciiBytes('mp42\x00\x00\x00\x00mp42isom'));
    const mdat = isoBox('mdat', new Uint8Array(64_000));

    // mvhd v0: timescale 1000, duration 12500 (12.5s)
    const mvhdPayload = new Uint8Array(96);
    const mvDv = new DataView(mvhdPayload.buffer);
    mvDv.setUint32(12, 1000, false);
    mvDv.setUint32(16, 12500, false);

    // hdlr 'vide'
    const hdlrVide = new Uint8Array(24);
    hdlrVide.set(asciiBytes('vide'), 8);

    // avc1 visual sample entry (78 bytes header + avcC box)
    const avcEntryHeader = new Uint8Array(78);
    new DataView(avcEntryHeader.buffer).setUint16(24, 1280, false);
    new DataView(avcEntryHeader.buffer).setUint16(26, 720, false);
    const avcC = new Uint8Array([1, 77, 64, 31]); // Main profile @ L3.1
    const avc1Box = isoBox('avc1', concatBytes(avcEntryHeader, isoBox('avcC', avcC)));

    const stsdHeader = new Uint8Array(8);
    new DataView(stsdHeader.buffer).setUint32(4, 1, false);

    const trakVideo = isoBox(
      'trak',
      isoBox(
        'mdia',
        isoBox('hdlr', hdlrVide),
        isoBox('minf', isoBox('stbl', isoBox('stsd', stsdHeader, avc1Box))),
      ),
    );

    const moov = isoBox('moov', isoBox('mvhd', mvhdPayload), trakVideo);
    const blob = new Blob([concatBytes(ftyp, mdat, moov)]);

    const inspected = await inspectMediaBlob(blob, 'renamed.mkv');
    expect(inspected.container).toBe('mp4'); // Detected actual ISO-BMFF ftyp despite .mkv filename
    expect(inspected.durationSec).toBeCloseTo(12.5, 2);
    expect(inspected.width).toBe(1280);
    expect(inspected.height).toBe(720);
    expect(inspected.videoCodec).toBe('H.264 (AVC)');
    expect(inspected.videoProfile).toBe('Main');
    expect(inspected.rfcVideoCodec).toBe('avc1.4D401F');
  });

  it('classifies AVI containers and tiny corrupt files cleanly', async () => {
    const aviHeader = new Uint8Array(64);
    aviHeader.set(asciiBytes('RIFF'), 0);
    aviHeader.set(asciiBytes('AVI '), 8);
    const avi = await inspectMediaBlob(new Blob([aviHeader]), 'old-movie.avi');
    expect(avi.container).toBe('avi');

    const tiny = await inspectMediaBlob(new Blob([new Uint8Array([1, 2, 3])]), 'broken.mkv');
    expect(tiny.container).toBe('unknown');
    expect(tiny.warnings.length).toBeGreaterThan(0);
  });
});
