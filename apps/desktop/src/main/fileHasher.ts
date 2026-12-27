import crypto from 'node:crypto';
import fs from 'node:fs';
import { SYNC_DEFAULTS } from '@cinetogether/shared';

/**
 * Computes the Stage 1 deterministic fingerprint matching the web client format:
 * 8-byte IEEE-754 big-endian file size + 1 MiB slices at start, middle, and end.
 */
export async function computeNativeQuickFingerprint(
  filePath: string,
  sampleBytes = SYNC_DEFAULTS.QUICK_HASH_SAMPLE_BYTES,
): Promise<string> {
  const fh = await fs.promises.open(filePath, 'r');
  try {
    const stat = await fh.stat();
    const size = stat.size;

    const header = Buffer.alloc(8);
    header.writeDoubleBE(size, 0);

    const regions: Array<[number, number]> = [];
    if (size <= sampleBytes * 3) {
      regions.push([0, size]);
    } else {
      const startEnd = sampleBytes;
      const midStart = Math.max(0, Math.floor((size - sampleBytes) / 2));
      const midEnd = Math.min(size, midStart + sampleBytes);
      const tailStart = Math.max(0, size - sampleBytes);
      regions.push([0, startEnd], [midStart, midEnd], [tailStart, size]);
    }

    const hash = crypto.createHash('sha256');
    hash.update(header);

    const buf = Buffer.allocUnsafe(sampleBytes);
    for (const [start, end] of regions) {
      const len = Math.max(0, end - start);
      if (len === 0) continue;
      const { bytesRead } = await fh.read(buf, 0, len, start);
      if (bytesRead > 0) {
        hash.update(buf.subarray(0, bytesRead));
      }
    }

    return hash.digest('hex');
  } finally {
    await fh.close();
  }
}

export interface NativeFullHashCallbacks {
  onProgress: (progress: number) => void;
  onStateChange?: (state: 'paused' | 'resumed') => void;
  onComplete: (hash: string) => void;
  onCancelled: () => void;
  onError: (message: string) => void;
}

/**
 * Bounded 4 MiB streaming SHA-256 hasher supporting pause/resume during active playback
 * and immediate cancellation for 2 GB – 20+ GB files without loading into memory.
 */
export class NativeFullHashJob {
  private paused = false;
  private cancelled = false;
  private finished = false;
  private resumeResolvers: Array<() => void> = [];
  private stream: fs.ReadStream | null = null;

  constructor(
    private readonly filePath: string,
    private readonly fileSize: number,
    private readonly callbacks: NativeFullHashCallbacks,
  ) {}

  start(): void {
    void this.run();
  }

  pause(): void {
    if (this.finished || this.cancelled || this.paused) return;
    this.paused = true;
    this.stream?.pause();
    this.callbacks.onStateChange?.('paused');
  }

  resume(): void {
    if (this.finished || this.cancelled || !this.paused) return;
    this.paused = false;
    this.stream?.resume();
    for (const resolve of this.resumeResolvers) resolve();
    this.resumeResolvers = [];
    this.callbacks.onStateChange?.('resumed');
  }

  cancel(): void {
    if (this.finished || this.cancelled) return;
    this.cancelled = true;
    this.finished = true;
    this.stream?.destroy();
    for (const resolve of this.resumeResolvers) resolve();
    this.resumeResolvers = [];
    this.callbacks.onCancelled();
  }

  private async waitIfPaused(): Promise<void> {
    if (!this.paused || this.cancelled) return;
    await new Promise<void>((resolve) => {
      this.resumeResolvers.push(resolve);
    });
  }

  private async run(): Promise<void> {
    try {
      const hash = crypto.createHash('sha256');
      let bytesHashed = 0;
      let lastReportedPct = -1;

      const stream = fs.createReadStream(this.filePath, {
        highWaterMark: SYNC_DEFAULTS.FULL_HASH_CHUNK_BYTES,
      });
      this.stream = stream;

      for await (const chunk of stream) {
        if (this.cancelled) return;
        await this.waitIfPaused();
        if (this.cancelled) return;

        const buf = chunk as Buffer;
        hash.update(buf);
        bytesHashed += buf.length;

        const progress = this.fileSize > 0 ? Math.min(1, bytesHashed / this.fileSize) : 1;
        const pct = Math.floor(progress * 50); // throttle to ~2% increments
        if (pct !== lastReportedPct) {
          lastReportedPct = pct;
          this.callbacks.onProgress(progress);
        }
      }

      if (this.cancelled) return;
      this.finished = true;
      this.callbacks.onProgress(1);
      this.callbacks.onComplete(hash.digest('hex'));
    } catch (err) {
      if (this.cancelled || this.finished) return;
      this.finished = true;
      this.callbacks.onError(err instanceof Error ? err.message : 'Full file hash failed.');
    } finally {
      this.stream = null;
    }
  }
}
