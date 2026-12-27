import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  FfmpegConversionManager,
  probeWithFfprobe,
} from '../../apps/desktop/src/main/ffmpegService.js';

const VENDOR_DIR = path.resolve('apps/desktop/vendor/win32-x64');
const FFMPEG_EXE = path.join(VENDOR_DIR, 'ffmpeg.exe');
const FFPROBE_EXE = path.join(VENDOR_DIR, 'ffprobe.exe');

const HAS_VENDOR_FFMPEG =
  process.platform === 'win32' &&
  fs.existsSync(FFMPEG_EXE) &&
  fs.existsSync(FFPROBE_EXE);

function runFfmpeg(args: string[]): { ok: boolean; error?: string } {
  try {
    execFileSync(FFMPEG_EXE, ['-y', '-hide_banner', '-loglevel', 'error', ...args], {
      windowsHide: true,
      timeout: 30_000,
    });
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

describe.skipIf(!HAS_VENDOR_FFMPEG)('Desktop FFprobe / FFmpeg real container & codec fixtures', () => {
  let tmpDir = '';
  let mp4H264Aac = '';
  let mkvH264Aac = '';
  let mkvHevcMain10 = '';
  let mkvAc3 = '';
  let mkvEac3 = '';
  let mkvDualAudioSubs = '';
  let corruptMkv = '';

  beforeAll(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ct-ffmpeg-fixtures-'));

    mp4H264Aac = path.join(tmpDir, 'sample-h264-aac.mp4');
    runFfmpeg([
      '-f', 'lavfi', '-i', 'testsrc=duration=0.4:size=320x180:rate=24',
      '-f', 'lavfi', '-i', 'sine=frequency=440:duration=0.4',
      '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
      '-c:a', 'aac', '-ac', '2',
      mp4H264Aac,
    ]);

    mkvH264Aac = path.join(tmpDir, 'sample-h264-aac.mkv');
    runFfmpeg([
      '-f', 'lavfi', '-i', 'testsrc=duration=0.4:size=320x180:rate=24',
      '-f', 'lavfi', '-i', 'sine=frequency=440:duration=0.4',
      '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
      '-c:a', 'aac', '-ac', '2',
      mkvH264Aac,
    ]);

    mkvHevcMain10 = path.join(tmpDir, 'sample-hevc-10bit.mkv');
    const hevcRes = runFfmpeg([
      '-f', 'lavfi', '-i', 'testsrc=duration=0.4:size=320x180:rate=24',
      '-f', 'lavfi', '-i', 'sine=frequency=440:duration=0.4',
      '-c:v', 'libx265', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p10le',
      '-c:a', 'aac',
      mkvHevcMain10,
    ]);
    if (!hevcRes.ok) mkvHevcMain10 = '';

    mkvAc3 = path.join(tmpDir, 'sample-h264-ac3.mkv');
    runFfmpeg([
      '-f', 'lavfi', '-i', 'testsrc=duration=0.4:size=320x180:rate=24',
      '-f', 'lavfi', '-i', 'sine=frequency=440:duration=0.4',
      '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
      '-c:a', 'ac3', '-ac', '2',
      mkvAc3,
    ]);

    mkvEac3 = path.join(tmpDir, 'sample-h264-eac3.mkv');
    runFfmpeg([
      '-f', 'lavfi', '-i', 'testsrc=duration=0.4:size=320x180:rate=24',
      '-f', 'lavfi', '-i', 'sine=frequency=440:duration=0.4',
      '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
      '-c:a', 'eac3', '-ac', '2',
      mkvEac3,
    ]);

    const srtFile = path.join(tmpDir, 'sub.srt');
    fs.writeFileSync(srtFile, '1\n00:00:00,000 --> 00:00:00,400\nHello CineTogether\n');
    mkvDualAudioSubs = path.join(tmpDir, 'sample-dual-audio-ass.mkv');
    runFfmpeg([
      '-f', 'lavfi', '-i', 'testsrc=duration=0.4:size=320x180:rate=24',
      '-f', 'lavfi', '-i', 'sine=frequency=440:duration=0.4',
      '-f', 'lavfi', '-i', 'sine=frequency=660:duration=0.4',
      '-i', srtFile,
      '-map', '0:v:0', '-map', '1:a:0', '-map', '2:a:0', '-map', '3:s:0',
      '-metadata:s:a:0', 'language=eng', '-metadata:s:a:0', 'title=English Stereo',
      '-metadata:s:a:1', 'language=jpn', '-metadata:s:a:1', 'title=Japanese Original',
      '-metadata:s:s:0', 'language=eng', '-metadata:s:s:0', 'title=English ASS',
      '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
      '-c:a', 'aac',
      '-c:s', 'ass',
      mkvDualAudioSubs,
    ]);

    corruptMkv = path.join(tmpDir, 'corrupt.mkv');
    fs.writeFileSync(corruptMkv, Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0x00, 0x01, 0xff]));
  }, 60_000);

  afterAll(() => {
    if (tmpDir) {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('probes MP4 H.264 8-bit + AAC accurately', async () => {
    const stat = fs.statSync(mp4H264Aac);
    const meta = await probeWithFfprobe({
      ffprobePath: FFPROBE_EXE,
      filePath: mp4H264Aac,
      fileName: 'sample-h264-aac.mp4',
      fileSize: stat.size,
    });
    expect(meta.container).toBe('mp4');
    expect(meta.videoCodec).toBe('H.264 (AVC)');
    expect(meta.bitDepth).toBe(8);
    expect(meta.width).toBe(320);
    expect(meta.height).toBe(180);
    expect(meta.audioCodec).toBe('AAC');
    expect(meta.duration).toBeGreaterThan(0.2);
  });

  it('probes MKV H.264 + AAC, AC-3, and E-AC-3 accurately without filename guessing', async () => {
    const mkvMeta = await probeWithFfprobe({
      ffprobePath: FFPROBE_EXE,
      filePath: mkvH264Aac,
      fileName: 'unrelated-10bit-hevc-name.mkv',
      fileSize: fs.statSync(mkvH264Aac).size,
    });
    expect(mkvMeta.container).toBe('matroska');
    expect(mkvMeta.videoCodec).toBe('H.264 (AVC)');
    expect(mkvMeta.bitDepth).toBe(8);
    expect(mkvMeta.audioCodec).toBe('AAC');

    const ac3Meta = await probeWithFfprobe({
      ffprobePath: FFPROBE_EXE,
      filePath: mkvAc3,
      fileName: 'sample-ac3.mkv',
      fileSize: fs.statSync(mkvAc3).size,
    });
    expect(ac3Meta.audioCodec).toBe('AC-3 (Dolby Digital)');

    const eac3Meta = await probeWithFfprobe({
      ffprobePath: FFPROBE_EXE,
      filePath: mkvEac3,
      fileName: 'sample-eac3.mkv',
      fileSize: fs.statSync(mkvEac3).size,
    });
    expect(eac3Meta.audioCodec).toBe('E-AC-3 (Dolby Digital Plus)');
  });

  it('probes HEVC Main 10 (10-bit) MKV accurately when encoded', async () => {
    if (!mkvHevcMain10) return;
    const meta = await probeWithFfprobe({
      ffprobePath: FFPROBE_EXE,
      filePath: mkvHevcMain10,
      fileName: 'sample-hevc-10bit.mkv',
      fileSize: fs.statSync(mkvHevcMain10).size,
    });
    expect(meta.container).toBe('matroska');
    expect(meta.videoCodec).toBe('HEVC (H.265)');
    expect(meta.bitDepth).toBe(10);
  });

  it('extracts multiple audio tracks with languages and embedded ASS subtitles', async () => {
    const meta = await probeWithFfprobe({
      ffprobePath: FFPROBE_EXE,
      filePath: mkvDualAudioSubs,
      fileName: 'dual-audio.mkv',
      fileSize: fs.statSync(mkvDualAudioSubs).size,
    });
    expect(meta.audioTracks).toHaveLength(2);
    expect(meta.audioTracks?.[0]?.language).toBe('eng');
    expect(meta.audioTracks?.[1]?.language).toBe('jpn');
    expect(meta.subtitleTracks).toHaveLength(1);
    expect(meta.subtitleTracks?.[0]?.codec).toBe('ASS / SSA');
  });

  it('fails cleanly on corrupt MKV input', async () => {
    await expect(
      probeWithFfprobe({
        ffprobePath: FFPROBE_EXE,
        filePath: corruptMkv,
        fileName: 'corrupt.mkv',
        fileSize: fs.statSync(corruptMkv).size,
      }),
    ).rejects.toThrow();
  });

  it('runs local FFmpeg remux and audio-AAC compatibility conversions cleanly', async () => {
    const cacheDir = path.join(tmpDir, 'conv-cache');
    const manager = new FfmpegConversionManager(cacheDir);

    const remuxResult = await manager.startConversion({
      ffmpegPath: FFMPEG_EXE,
      inputPath: mkvH264Aac,
      inputFileName: 'sample-h264-aac.mkv',
      inputSize: fs.statSync(mkvH264Aac).size,
      inputMtimeMs: fs.statSync(mkvH264Aac).mtimeMs,
      durationSec: 1,
      strategy: 'remux',
      onUpdate: () => undefined,
      onCompletedFile: (outPath) => `nf-0000000000000001:${path.basename(outPath)}`,
    });
    expect(remuxResult.status).toBe('completed');
    expect(remuxResult.outputHandleId).toContain('nf-0000000000000001');

    const audioResult = await manager.startConversion({
      ffmpegPath: FFMPEG_EXE,
      inputPath: mkvAc3,
      inputFileName: 'sample-h264-ac3.mkv',
      inputSize: fs.statSync(mkvAc3).size,
      inputMtimeMs: fs.statSync(mkvAc3).mtimeMs,
      durationSec: 1,
      strategy: 'audio_aac',
      onUpdate: () => undefined,
      onCompletedFile: (outPath) => `nf-0000000000000002:${path.basename(outPath)}`,
    });
    expect(audioResult.status).toBe('completed');
    const convertedFiles = fs.readdirSync(cacheDir).filter((f) => f.endsWith('.mp4'));
    expect(convertedFiles.length).toBe(2);
    const outProbe = await probeWithFfprobe({
      ffprobePath: FFPROBE_EXE,
      filePath: path.join(cacheDir, convertedFiles[1]!),
      fileName: 'converted.mp4',
      fileSize: fs.statSync(path.join(cacheDir, convertedFiles[1]!)).size,
    });
    expect(outProbe.container).toBe('mp4');
    expect(outProbe.videoCodec).toBe('H.264 (AVC)');
    expect(outProbe.audioCodec).toBe('AAC');
  });
});
