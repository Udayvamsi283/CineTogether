import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import type { DesktopBinaryDiagnostic } from '../shared/desktopContracts.js';

const execFileAsync = promisify(execFile);

export interface ResolvedBinaries {
  mpv: DesktopBinaryDiagnostic;
  ffmpeg: DesktopBinaryDiagnostic;
  ffprobe: DesktopBinaryDiagnostic;
}

function isRegularFile(filePath: string): boolean {
  try {
    return fs.statSync(filePath).isFile();
  } catch {
    return false;
  }
}

async function probeBinaryVersion(
  binaryPath: string,
  versionFlag: '--version' | '-version',
): Promise<{ ok: boolean; version: string | null; blockedReason?: string }> {
  try {
    const { stdout, stderr } = await execFileAsync(binaryPath, [versionFlag], {
      timeout: 4500,
      maxBuffer: 256 * 1024,
      windowsHide: true,
    });
    const firstLine = (stdout || stderr || '')
      .split(/\r?\n/)
      .map((l) => l.trim())
      .find(Boolean);
    return {
      ok: true,
      version: firstLine ? firstLine.slice(0, 120) : 'detected',
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const blocked =
      /Application Control|Smart App Control|EACCES|operation did not complete successfully/i.test(
        msg,
      );
    return {
      ok: false,
      version: null,
      blockedReason: blocked
        ? 'Blocked by Windows Application Control / Smart App Control policy.'
        : msg.slice(0, 200),
    };
  }
}

function findInSystemPath(exeName: string): string | null {
  const pathEnv = process.env.PATH || '';
  for (const dir of pathEnv.split(path.delimiter)) {
    const trimmed = dir.trim();
    if (!trimmed) continue;
    const candidate = path.join(trimmed, exeName);
    if (isRegularFile(candidate)) {
      return candidate;
    }
  }
  return null;
}

async function resolveOneBinary(params: {
  exeName: string;
  versionFlag: '--version' | '-version';
  customPath?: string;
  envVarName: string;
  resourcesPath?: string;
  vendorDir: string;
}): Promise<DesktopBinaryDiagnostic> {
  const candidates: Array<{
    path: string;
    source: DesktopBinaryDiagnostic['source'];
  }> = [];

  const envOverride = process.env[params.envVarName]?.trim();
  if (envOverride && isRegularFile(envOverride)) {
    candidates.push({ path: envOverride, source: 'env' });
  }
  if (params.customPath?.trim() && isRegularFile(params.customPath.trim())) {
    candidates.push({ path: params.customPath.trim(), source: 'env' });
  }
  if (params.resourcesPath) {
    const bundled = path.join(params.resourcesPath, 'bin', params.exeName);
    if (isRegularFile(bundled)) {
      candidates.push({ path: bundled, source: 'bundled' });
    }
  }
  const vendored = path.join(params.vendorDir, params.exeName);
  if (isRegularFile(vendored)) {
    candidates.push({ path: vendored, source: 'vendor' });
  }
  const sys = findInSystemPath(params.exeName);
  if (sys) {
    candidates.push({ path: sys, source: 'system' });
  }

  let lastBlockedReason: string | null = null;
  for (const candidate of candidates) {
    const probe = await probeBinaryVersion(candidate.path, params.versionFlag);
    if (probe.ok) {
      return {
        available: true,
        path: candidate.path,
        version: probe.version,
        source: candidate.source,
        blockedReason: null,
      };
    }
    if (probe.blockedReason) {
      lastBlockedReason = probe.blockedReason;
    }
  }

  return {
    available: false,
    path: candidates[0]?.path ?? null,
    version: null,
    source: 'missing',
    blockedReason:
      lastBlockedReason ??
      `${params.exeName} was not found in bundled bin/, vendor/, or PATH.`,
  };
}

export async function resolveDesktopBinaries(options: {
  resourcesPath?: string;
  vendorDir: string;
  customMpvPath?: string;
  customFfmpegPath?: string;
  customFfprobePath?: string;
}): Promise<ResolvedBinaries> {
  const mpvExe = process.platform === 'win32' ? 'mpv.exe' : 'mpv';
  const ffmpegExe = process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg';
  const ffprobeExe = process.platform === 'win32' ? 'ffprobe.exe' : 'ffprobe';

  const [mpv, ffmpeg, ffprobe] = await Promise.all([
    resolveOneBinary({
      exeName: mpvExe,
      versionFlag: '--version',
      customPath: options.customMpvPath,
      envVarName: 'CINETOGETHER_MPV_PATH',
      resourcesPath: options.resourcesPath,
      vendorDir: options.vendorDir,
    }),
    resolveOneBinary({
      exeName: ffmpegExe,
      versionFlag: '-version',
      customPath: options.customFfmpegPath,
      envVarName: 'CINETOGETHER_FFMPEG_PATH',
      resourcesPath: options.resourcesPath,
      vendorDir: options.vendorDir,
    }),
    resolveOneBinary({
      exeName: ffprobeExe,
      versionFlag: '-version',
      customPath: options.customFfprobePath,
      envVarName: 'CINETOGETHER_FFPROBE_PATH',
      resourcesPath: options.resourcesPath,
      vendorDir: options.vendorDir,
    }),
  ]);

  return { mpv, ffmpeg, ffprobe };
}
