import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export type RegisteredFileKind = 'movie' | 'subtitle' | 'converted';

export interface RegisteredNativeFile {
  handleId: string;
  filePath: string;
  fileName: string;
  fileSize: number;
  mtimeMs: number;
  kind: RegisteredFileKind;
}

const ALLOWED_MEDIA_EXTENSIONS = new Set([
  '.mp4',
  '.mkv',
  '.webm',
  '.mov',
  '.m4v',
  '.avi',
  '.flv',
  '.ts',
  '.m2ts',
  '.wmv',
  '.mpg',
  '.mpeg',
  '.ogv',
]);

const ALLOWED_SUBTITLE_EXTENSIONS = new Set(['.srt', '.vtt', '.ass', '.ssa', '.sub']);

/**
 * Keeps OS filesystem paths strictly inside Electron's main process.
 * Renderer and Socket.IO signaling only ever receive opaque handle IDs and filenames.
 */
export class FileHandleRegistry {
  private readonly handles = new Map<string, RegisteredNativeFile>();
  private readonly pathToHandle = new Map<string, string>();

  register(filePath: string, kind: RegisteredFileKind): RegisteredNativeFile {
    const resolved = path.resolve(filePath);
    const stat = fs.statSync(resolved);
    if (!stat.isFile()) {
      throw new Error('Selected path is not a regular file.');
    }

    const ext = path.extname(resolved).toLowerCase();
    if (kind === 'subtitle') {
      if (!ALLOWED_SUBTITLE_EXTENSIONS.has(ext)) {
        throw new Error(`Unsupported subtitle extension: ${ext || '(none)'}`);
      }
    } else if (!ALLOWED_MEDIA_EXTENSIONS.has(ext)) {
      throw new Error(`Unsupported media file extension: ${ext || '(none)'}`);
    }

    const existingId = this.pathToHandle.get(`${kind}:${resolved}`);
    if (existingId) {
      const existing = this.handles.get(existingId);
      if (existing && existing.mtimeMs === stat.mtimeMs && existing.fileSize === stat.size) {
        return existing;
      }
    }

    const handleId = `nf-${crypto.randomBytes(10).toString('hex')}`;
    const entry: RegisteredNativeFile = {
      handleId,
      filePath: resolved,
      fileName: path.basename(resolved),
      fileSize: stat.size,
      mtimeMs: stat.mtimeMs,
      kind,
    };

    this.handles.set(handleId, entry);
    this.pathToHandle.set(`${kind}:${resolved}`, handleId);
    return entry;
  }

  get(handleId: string): RegisteredNativeFile | null {
    const entry = this.handles.get(handleId);
    if (!entry) return null;
    if (!fs.existsSync(entry.filePath)) {
      this.handles.delete(handleId);
      return null;
    }
    return entry;
  }

  clear(): void {
    this.handles.clear();
    this.pathToHandle.clear();
  }
}
