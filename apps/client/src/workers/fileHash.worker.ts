import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';

export interface HashWorkerRequest {
  type: 'start' | 'pause' | 'resume' | 'cancel';
  jobId: string;
  file?: File;
  chunkSizeBytes?: number;
}

export type HashWorkerResponse =
  | { type: 'progress'; jobId: string; progress: number }
  | { type: 'paused'; jobId: string; progress: number }
  | { type: 'resumed'; jobId: string; progress: number }
  | { type: 'complete'; jobId: string; hash: string }
  | { type: 'cancelled'; jobId: string }
  | { type: 'error'; jobId: string; message: string };

let activeJobId: string | null = null;
let cancelledJobId: string | null = null;
let pausedJobId: string | null = null;
let resumeResolver: (() => void) | null = null;

function waitForResume(jobId: string): Promise<void> {
  return new Promise((resolve) => {
    if (pausedJobId !== jobId || cancelledJobId === jobId) {
      resolve();
      return;
    }
    resumeResolver = resolve;
  });
}

self.onmessage = async (event: MessageEvent<HashWorkerRequest>) => {
  const msg = event.data;

  if (msg.type === 'cancel') {
    cancelledJobId = msg.jobId;
    if (resumeResolver) {
      resumeResolver();
      resumeResolver = null;
    }
    return;
  }

  if (msg.type === 'pause') {
    if (activeJobId === msg.jobId) {
      pausedJobId = msg.jobId;
    }
    return;
  }

  if (msg.type === 'resume') {
    if (pausedJobId === msg.jobId) {
      pausedJobId = null;
      if (resumeResolver) {
        resumeResolver();
        resumeResolver = null;
      }
    }
    return;
  }

  if (msg.type !== 'start' || !msg.file) return;

  const { jobId, file } = msg;
  const chunkSize = msg.chunkSizeBytes ?? 4 * 1024 * 1024;
  activeJobId = jobId;
  cancelledJobId = null;
  pausedJobId = null;

  try {
    const hasher = sha256.create();
    const totalSize = file.size;
    let offset = 0;
    let lastReportedPct = -1;

    while (offset < totalSize) {
      if (cancelledJobId === jobId || activeJobId !== jobId) {
        self.postMessage({ type: 'cancelled', jobId } satisfies HashWorkerResponse);
        return;
      }

      if (pausedJobId === jobId) {
        const progress = totalSize > 0 ? offset / totalSize : 0;
        self.postMessage({ type: 'paused', jobId, progress } satisfies HashWorkerResponse);
        await waitForResume(jobId);
        if (cancelledJobId === jobId || activeJobId !== jobId) {
          self.postMessage({ type: 'cancelled', jobId } satisfies HashWorkerResponse);
          return;
        }
        self.postMessage({ type: 'resumed', jobId, progress } satisfies HashWorkerResponse);
      }

      const end = Math.min(offset + chunkSize, totalSize);
      const buffer = await file.slice(offset, end).arrayBuffer();
      hasher.update(new Uint8Array(buffer));
      offset = end;

      const progress = totalSize > 0 ? offset / totalSize : 1;
      const pct = Math.floor(progress * 100);
      if (pct !== lastReportedPct && (pct % 5 === 0 || pct === 100)) {
        lastReportedPct = pct;
        self.postMessage({
          type: 'progress',
          jobId,
          progress,
        } satisfies HashWorkerResponse);
      }
    }

    const digest = bytesToHex(hasher.digest());
    self.postMessage({
      type: 'complete',
      jobId,
      hash: digest,
    } satisfies HashWorkerResponse);
  } catch (err) {
    self.postMessage({
      type: 'error',
      jobId,
      message: err instanceof Error ? err.message : 'Failed to hash file.',
    } satisfies HashWorkerResponse);
  }
};
