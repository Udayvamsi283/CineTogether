import { SYNC_DEFAULTS } from '@cinetogether/shared';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import type { HashWorkerResponse } from '../../workers/fileHash.worker';

/**
 * In-session cache of computed hashes keyed by file identity (name + size + lastModified),
 * avoiding repeated full-file hashing if the user re-selects the same local movie.
 */
const sessionHashCache = new Map<string, { quickHash: string; fullHash?: string }>();

export function buildFileCacheKey(file: Pick<File, 'name' | 'size' | 'lastModified'>): string {
  return `${file.name}:${file.size}:${file.lastModified}`;
}

export function getCachedFileHashes(
  file: Pick<File, 'name' | 'size' | 'lastModified'>,
): { quickHash: string; fullHash?: string } | undefined {
  return sessionHashCache.get(buildFileCacheKey(file));
}

export function setCachedFileHashes(
  file: Pick<File, 'name' | 'size' | 'lastModified'>,
  hashes: { quickHash: string; fullHash?: string },
): void {
  sessionHashCache.set(buildFileCacheKey(file), hashes);
}

/**
 * Stage 1: Fast deterministic fingerprint over file size + sampled slices from
 * beginning, middle, and end of the file. Does NOT prove full-file identity,
 * and never loads the entire movie into memory.
 */
export async function computeQuickFileFingerprint(
  file: Pick<File, 'size' | 'slice'>,
  sampleBytes = SYNC_DEFAULTS.QUICK_HASH_SAMPLE_BYTES,
): Promise<string> {
  const size = file.size;
  const header = new DataView(new ArrayBuffer(8));
  header.setFloat64(0, size, false);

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

  const hasher = sha256.create();
  hasher.update(new Uint8Array(header.buffer));

  for (const [start, end] of regions) {
    const buf = await file.slice(start, end).arrayBuffer();
    hasher.update(new Uint8Array(buf));
  }

  return bytesToHex(hasher.digest());
}

export interface FullHashController {
  pause: () => void;
  resume: () => void;
  isPaused: () => boolean;
  cancel: () => void;
  promise: Promise<string | null>;
}

/**
 * Stage 2: Runs incremental SHA-256 hashing inside a dedicated Web Worker,
 * reading bounded 4 MiB chunks from the File without allocating a giant ArrayBuffer.
 * Supports pausing during active movie playback while preserving incremental hash state.
 */
export function startFullFileHashWorker(
  file: File,
  onProgress: (progress: number) => void,
  onStateChange?: (paused: boolean) => void,
): FullHashController {
  const jobId = `hash-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const worker = new Worker(
    new URL('../../workers/fileHash.worker.ts', import.meta.url),
    { type: 'module' },
  );

  let settled = false;
  let paused = false;

  const cleanup = () => {
    worker.terminate();
  };

  const promise = new Promise<string | null>((resolve, reject) => {
    worker.onmessage = (event: MessageEvent<HashWorkerResponse>) => {
      const data = event.data;
      if (data.jobId !== jobId) return;

      if (data.type === 'progress') {
        onProgress(data.progress);
      } else if (data.type === 'paused') {
        paused = true;
        onStateChange?.(true);
      } else if (data.type === 'resumed') {
        paused = false;
        onStateChange?.(false);
      } else if (data.type === 'complete') {
        settled = true;
        cleanup();
        resolve(data.hash);
      } else if (data.type === 'cancelled') {
        settled = true;
        cleanup();
        resolve(null);
      } else if (data.type === 'error') {
        settled = true;
        cleanup();
        reject(new Error(data.message));
      }
    };

    worker.onerror = (err) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error(err.message || 'File hashing worker crashed.'));
    };

    worker.postMessage({
      type: 'start',
      jobId,
      file,
      chunkSizeBytes: SYNC_DEFAULTS.FULL_HASH_CHUNK_BYTES,
    });
  });

  return {
    pause: () => {
      if (!settled && !paused) {
        paused = true;
        worker.postMessage({ type: 'pause', jobId });
        onStateChange?.(true);
      }
    },
    resume: () => {
      if (!settled && paused) {
        paused = false;
        worker.postMessage({ type: 'resume', jobId });
        onStateChange?.(false);
      }
    },
    isPaused: () => paused,
    cancel: () => {
      if (!settled) {
        settled = true;
        worker.postMessage({ type: 'cancel', jobId });
        cleanup();
      }
    },
    promise,
  };
}
