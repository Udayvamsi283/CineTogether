import { execFile, spawn, type ChildProcess } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import type {
  LocalMediaMetadata,
  MediaAudioTrackInfo,
  MediaSubtitleTrackInfo,
} from '@cinetogether/shared';
import type { ConversionJobState, ConversionStrategy } from '../shared/desktopContracts.js';

const execFileAsync = promisify(execFile);

interface FfprobeStream {
  index: number;
  codec_type?: 'video' | 'audio' | 'subtitle' | 'data';
  codec_name?: string;
  codec_long_name?: string;
  profile?: string;
  width?: number;
  height?: number;
  pix_fmt?: string;
  bits_per_raw_sample?: string;
  r_frame_rate?: string;
  avg_frame_rate?: string;
  color_transfer?: string;
  color_primaries?: string;
  channels?: number;
  bit_rate?: string;
  tags?: {
    language?: string;
    title?: string;
  };
}

interface FfprobeResult {
  format?: {
    format_name?: string;
    duration?: string;
    size?: string;
    bit_rate?: string;
  };
  streams?: FfprobeStream[];
}

function parseFrameRate(raw?: string): number | undefined {
  if (!raw) return undefined;
  const parts = raw.split('/');
  if (parts.length !== 2) return undefined;
  const num = Number(parts[0]);
  const den = Number(parts[1]);
  if (!Number.isFinite(num) || !Number.isFinite(den) || den <= 0 || num <= 0) {
    return undefined;
  }
  return Number((num / den).toFixed(2));
}

function inferBitDepth(stream: FfprobeStream): number | undefined {
  if (stream.bits_per_raw_sample) {
    const n = Number(stream.bits_per_raw_sample);
    if (Number.isFinite(n) && n > 0) return n;
  }
  const pf = stream.pix_fmt?.toLowerCase() ?? '';
  if (pf.includes('12le') || pf.includes('12be')) return 12;
  if (pf.includes('10le') || pf.includes('10be') || pf.includes('p010')) return 10;
  if (pf.includes('yuv420p') || pf.includes('yuv422p') || pf.includes('nv12')) return 8;
  return undefined;
}

function inferChroma(pixFmt?: string): string | undefined {
  const pf = pixFmt?.toLowerCase() ?? '';
  if (pf.includes('420') || pf.includes('p010') || pf.includes('nv12')) return '4:2:0';
  if (pf.includes('422')) return '4:2:2';
  if (pf.includes('444')) return '4:4:4';
  return undefined;
}

function inferHdrFormat(transfer?: string): string | undefined {
  const tr = transfer?.toLowerCase() ?? '';
  if (tr === 'smpte2084') return 'HDR10 / PQ';
  if (tr === 'arib-std-b67') return 'HLG';
  if (tr === 'bt709' || tr === 'bt470bg' || tr === 'smpte170m') return 'SDR';
  return undefined;
}

function formatCodecDisplay(name?: string): string {
  switch (name?.toLowerCase()) {
    case 'h264':
      return 'H.264 (AVC)';
    case 'hevc':
      return 'HEVC (H.265)';
    case 'av1':
      return 'AV1';
    case 'vp9':
      return 'VP9';
    case 'vp8':
      return 'VP8';
    case 'aac':
      return 'AAC';
    case 'ac3':
      return 'AC-3 (Dolby Digital)';
    case 'eac3':
      return 'E-AC-3 (Dolby Digital Plus)';
    case 'truehd':
      return 'Dolby TrueHD';
    case 'dts':
      return 'DTS';
    case 'opus':
      return 'Opus';
    case 'vorbis':
      return 'Vorbis';
    case 'flac':
      return 'FLAC';
    case 'mp3':
      return 'MP3';
    case 'ass':
    case 'ssa':
      return 'ASS / SSA';
    case 'subrip':
    case 'srt':
      return 'SRT';
    case 'hdmv_pgs_subtitle':
      return 'PGS (Image)';
    default:
      return name ? name.toUpperCase() : 'Unknown';
  }
}

export async function probeWithFfprobe(params: {
  ffprobePath: string;
  filePath: string;
  fileName: string;
  fileSize: number;
  timeoutMs?: number;
}): Promise<LocalMediaMetadata> {
  const { stdout } = await execFileAsync(
    params.ffprobePath,
    ['-v', 'error', '-show_format', '-show_streams', '-of', 'json', params.filePath],
    {
      timeout: params.timeoutMs ?? 15_000,
      maxBuffer: 4 * 1024 * 1024,
      windowsHide: true,
    },
  );

  const parsed = JSON.parse(stdout) as FfprobeResult;
  const streams = parsed.streams ?? [];
  const videoStream = streams.find((s) => s.codec_type === 'video');
  const audioStreams = streams.filter((s) => s.codec_type === 'audio');
  const subStreams = streams.filter((s) => s.codec_type === 'subtitle');

  const duration = Number(parsed.format?.duration ?? 0);
  const rawFormat = parsed.format?.format_name ?? 'unknown';
  const ext = path.extname(params.fileName || params.filePath).toLowerCase();
  const container =
    rawFormat === 'matroska,webm'
      ? ext === '.webm'
        ? 'webm'
        : 'matroska'
      : rawFormat.includes('matroska')
        ? 'matroska'
        : rawFormat.includes('mp4')
          ? 'mp4'
          : rawFormat.split(',')[0] || 'unknown';

  const audioTracks: MediaAudioTrackInfo[] = audioStreams.map((a, idx) => ({
    index: idx,
    codec: formatCodecDisplay(a.codec_name),
    rawCodecId: a.codec_name,
    language: a.tags?.language || 'und',
    label: a.tags?.title || undefined,
    channels: a.channels,
    decodable: 'unknown',
  }));

  const subtitleTracks: MediaSubtitleTrackInfo[] = subStreams.map((s, idx) => ({
    index: idx,
    codec: formatCodecDisplay(s.codec_name),
    rawCodecId: s.codec_name,
    language: s.tags?.language || 'und',
    label: s.tags?.title || undefined,
  }));

  const videoBitrateKbps =
    videoStream?.bit_rate && Number.isFinite(Number(videoStream.bit_rate))
      ? Math.round(Number(videoStream.bit_rate) / 1000)
      : undefined;

  return {
    fileName: params.fileName,
    fileSize: params.fileSize,
    mimeType: container === 'mp4' ? 'video/mp4' : container === 'webm' ? 'video/webm' : '',
    duration: Number.isFinite(duration) && duration > 0 ? duration : 0,
    width: videoStream?.width ?? 0,
    height: videoStream?.height ?? 0,
    codecCompatible: Boolean(videoStream),
    container,
    videoCodec: videoStream ? formatCodecDisplay(videoStream.codec_name) : 'None',
    videoProfile: videoStream?.profile,
    bitDepth: videoStream ? inferBitDepth(videoStream) : undefined,
    chromaFormat: videoStream ? inferChroma(videoStream.pix_fmt) : undefined,
    frameRate: videoStream
      ? parseFrameRate(videoStream.avg_frame_rate) ?? parseFrameRate(videoStream.r_frame_rate)
      : undefined,
    videoBitrateKbps,
    hdrFormat: videoStream ? inferHdrFormat(videoStream.color_transfer) : undefined,
    audioCodec: audioTracks[0]?.codec,
    audioTracks,
    subtitleTracks,
    videoDecodable: Boolean(videoStream),
    audioDecodable: audioTracks.length > 0 ? 'unknown' : 'unknown',
    probeStatus: videoStream ? 'ready' : 'unsupported',
    errorCode: videoStream ? undefined : 'MEDIA_VIDEO_DECODE_FAILED',
  };
}

export function buildFfmpegConversionArgs(params: {
  inputPath: string;
  outputPath: string;
  strategy: ConversionStrategy;
  audioTrackIndex?: number;
  subtitleTrackIndex?: number | null;
}): string[] {
  const audioIdx = params.audioTrackIndex ?? 0;
  const base = ['-y', '-hide_banner', '-loglevel', 'error', '-i', params.inputPath];
  const mapArgs = ['-map', '0:v:0', '-map', `0:a:${audioIdx}?`];
  const subArgs =
    params.subtitleTrackIndex !== undefined && params.subtitleTrackIndex !== null
      ? ['-map', `0:s:${params.subtitleTrackIndex}?`, '-c:s', 'mov_text']
      : [];

  let codecArgs: string[];
  switch (params.strategy) {
    case 'remux':
      codecArgs = ['-c:v', 'copy', '-c:a', 'copy'];
      break;
    case 'audio_aac':
      codecArgs = ['-c:v', 'copy', '-c:a', 'aac', '-ac', '2', '-b:a', '256k'];
      break;
    case 'transcode_hdr':
      codecArgs = [
        '-vf',
        'zscale=t=linear:npl=100,format=gbrpf32le,zscale=p=bt709,tonemap=tonemap=hable:desat=0,zscale=t=bt709:m=bt709:r=tv,format=yuv420p',
        '-c:v',
        'libx264',
        '-preset',
        'fast',
        '-crf',
        '18',
        '-c:a',
        'aac',
        '-ac',
        '2',
        '-b:a',
        '256k',
      ];
      break;
    case 'transcode_sdr':
    default:
      codecArgs = [
        '-c:v',
        'libx264',
        '-preset',
        'fast',
        '-crf',
        '18',
        '-pix_fmt',
        'yuv420p',
        '-c:a',
        'aac',
        '-ac',
        '2',
        '-b:a',
        '256k',
      ];
      break;
  }

  return [
    ...base,
    ...mapArgs,
    ...subArgs,
    ...codecArgs,
    '-movflags',
    '+faststart',
    '-f',
    'mp4',
    '-progress',
    'pipe:1',
    params.outputPath,
  ];
}

export class FfmpegConversionManager {
  private readonly activeJobs = new Map<
    string,
    { child: ChildProcess; partPath: string; cancelled: boolean }
  >();

  constructor(private readonly cacheDir: string) {
    fs.mkdirSync(cacheDir, { recursive: true });
  }

  async checkFreeDiskSpaceBytes(requiredBytes: number): Promise<{
    ok: boolean;
    availableBytes: number | null;
  }> {
    try {
      const stats = await fs.promises.statfs(this.cacheDir);
      const available = Number(stats.bavail) * Number(stats.bsize);
      return {
        ok: available >= requiredBytes,
        availableBytes: available,
      };
    } catch {
      return { ok: true, availableBytes: null };
    }
  }

  computeCacheKey(params: {
    fileSize: number;
    mtimeMs: number;
    strategy: ConversionStrategy;
    audioTrackIndex: number;
    subtitleTrackIndex: number | null;
  }): string {
    return crypto
      .createHash('sha256')
      .update(JSON.stringify(params))
      .digest('hex')
      .slice(0, 20);
  }

  getCachedOutputPath(cacheKey: string): string | null {
    const candidate = path.join(this.cacheDir, `ct-${cacheKey}.mp4`);
    if (fs.existsSync(candidate)) {
      return candidate;
    }
    return null;
  }

  async startConversion(params: {
    ffmpegPath: string;
    inputPath: string;
    inputFileName: string;
    inputSize: number;
    inputMtimeMs: number;
    durationSec: number;
    strategy: ConversionStrategy;
    audioTrackIndex?: number;
    subtitleTrackIndex?: number | null;
    onUpdate: (job: ConversionJobState) => void;
    onCompletedFile: (outputPath: string, outputFileName: string) => string;
  }): Promise<ConversionJobState> {
    if (this.activeJobs.size >= 1) {
      throw new Error('Another local conversion job is already running. Cancel it first.');
    }

    const audioIdx = params.audioTrackIndex ?? 0;
    const subIdx = params.subtitleTrackIndex ?? null;
    const cacheKey = this.computeCacheKey({
      fileSize: params.inputSize,
      mtimeMs: params.inputMtimeMs,
      strategy: params.strategy,
      audioTrackIndex: audioIdx,
      subtitleTrackIndex: subIdx,
    });

    const cachedPath = this.getCachedOutputPath(cacheKey);
    const outputFileName = `${params.inputFileName.replace(/\.[^.]+$/, '')}.cinetogether.mp4`;
    const jobId = `conv-${crypto.randomBytes(6).toString('hex')}`;

    if (cachedPath) {
      const outputHandleId = params.onCompletedFile(cachedPath, outputFileName);
      const doneState: ConversionJobState = {
        jobId,
        status: 'completed',
        strategy: params.strategy,
        progress: 1,
        etaSeconds: 0,
        outputHandleId,
        outputFileName,
      };
      params.onUpdate(doneState);
      return doneState;
    }

    const requiredSpace = Math.max(256 * 1024 * 1024, Math.round(params.inputSize * 1.15));
    const space = await this.checkFreeDiskSpaceBytes(requiredSpace);
    if (!space.ok) {
      throw new Error(
        `Insufficient free disk space for temporary compatibility conversion (need ~${Math.round(
          requiredSpace / (1024 * 1024),
        )} MB).`,
      );
    }

    const finalPath = path.join(this.cacheDir, `ct-${cacheKey}.mp4`);
    const partPath = `${finalPath}.part`;
    fs.rmSync(partPath, { force: true });

    const args = buildFfmpegConversionArgs({
      inputPath: params.inputPath,
      outputPath: partPath,
      strategy: params.strategy,
      audioTrackIndex: audioIdx,
      subtitleTrackIndex: subIdx,
    });

    const child = spawn(params.ffmpegPath, args, {
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    const jobRecord = { child, partPath, cancelled: false };
    this.activeJobs.set(jobId, jobRecord);

    const initialState: ConversionJobState = {
      jobId,
      status: 'running',
      strategy: params.strategy,
      progress: 0,
      etaSeconds: null,
    };
    params.onUpdate(initialState);

    const startedAtMs = Date.now();
    let stdoutBuf = '';
    let stderrMsg = '';

    child.stderr?.on('data', (chunk: Buffer) => {
      if (stderrMsg.length < 2048) {
        stderrMsg += chunk.toString('utf8');
      }
    });

    child.stdout?.on('data', (chunk: Buffer) => {
      stdoutBuf += chunk.toString('utf8');
      while (true) {
        const nl = stdoutBuf.indexOf('\n');
        if (nl === -1) break;
        const line = stdoutBuf.slice(0, nl).trim();
        stdoutBuf = stdoutBuf.slice(nl + 1);
        if (line.startsWith('out_time_us=')) {
          const us = Number(line.slice('out_time_us='.length));
          if (Number.isFinite(us) && us >= 0 && params.durationSec > 0) {
            const outSec = us / 1_000_000;
            const progress = Math.max(0, Math.min(0.99, outSec / params.durationSec));
            const elapsedSec = (Date.now() - startedAtMs) / 1000;
            const etaSeconds =
              progress > 0.02
                ? Math.max(0, Math.round((elapsedSec / progress) * (1 - progress)))
                : null;
            params.onUpdate({
              jobId,
              status: 'running',
              strategy: params.strategy,
              progress,
              etaSeconds,
            });
          }
        }
      }
    });

    return new Promise<ConversionJobState>((resolve) => {
      child.once('error', (err) => {
        this.activeJobs.delete(jobId);
        fs.rmSync(partPath, { force: true });
        const failed: ConversionJobState = {
          jobId,
          status: 'failed',
          strategy: params.strategy,
          progress: 0,
          etaSeconds: null,
          errorMessage: err.message,
        };
        params.onUpdate(failed);
        resolve(failed);
      });

      child.once('exit', (code) => {
        this.activeJobs.delete(jobId);
        if (jobRecord.cancelled) {
          fs.rmSync(partPath, { force: true });
          const cancelled: ConversionJobState = {
            jobId,
            status: 'cancelled',
            strategy: params.strategy,
            progress: 0,
            etaSeconds: null,
          };
          params.onUpdate(cancelled);
          resolve(cancelled);
          return;
        }

        if (code === 0 && fs.existsSync(partPath)) {
          fs.renameSync(partPath, finalPath);
          const outputHandleId = params.onCompletedFile(finalPath, outputFileName);
          const done: ConversionJobState = {
            jobId,
            status: 'completed',
            strategy: params.strategy,
            progress: 1,
            etaSeconds: 0,
            outputHandleId,
            outputFileName,
          };
          params.onUpdate(done);
          resolve(done);
        } else {
          fs.rmSync(partPath, { force: true });
          const failed: ConversionJobState = {
            jobId,
            status: 'failed',
            strategy: params.strategy,
            progress: 0,
            etaSeconds: null,
            errorMessage: stderrMsg.trim() || `FFmpeg exited with code ${code ?? 'unknown'}`,
          };
          params.onUpdate(failed);
          resolve(failed);
        }
      });
    });
  }

  cancelJob(jobId: string): void {
    const job = this.activeJobs.get(jobId);
    if (!job) return;
    job.cancelled = true;
    try {
      job.child.kill();
    } catch {
      // Ignore
    }
  }

  cancelAll(): void {
    for (const id of [...this.activeJobs.keys()]) {
      this.cancelJob(id);
    }
  }
}
