import crypto from 'node:crypto';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const VENDOR_DIR = path.join(ROOT_DIR, 'apps', 'desktop', 'vendor', 'win32-x64');
const CACHE_DIR = path.join(ROOT_DIR, 'apps', 'desktop', 'vendor', '.cache');
const NOTICES_PATH = path.join(VENDOR_DIR, 'THIRD_PARTY_NOTICES.txt');

const SOURCES = {
  mpv: {
    name: 'mpv (shinchiro x86_64 Windows build)',
    version: '20261210-git-afd386480c',
    archiveName: 'mpv-x86_64-20261210-git-afd386480c.7z',
    url: 'https://github.com/shinchiro/mpv-winbuild-cmake/releases/download/20261210/mpv-x86_64-20261210-git-afd386480c.7z',
    sha256: 'f91b579ecbbf620c7dcd4de100e5a79589fb5ea224e9d2e95c78c792d5eea63a',
    license: 'GPL-2.0-or-later (https://github.com/mpv-player/mpv/blob/master/LICENSE.GPL)',
  },
  ffmpeg: {
    name: 'FFmpeg & FFprobe (Gyan full static build)',
    version: '9.1',
    archiveName: 'ffmpeg-9.1-full_build.zip',
    url: 'https://github.com/GyanD/codexffmpeg/releases/download/9.1/ffmpeg-9.1-full_build.zip',
    sha256: 'f9a83be8f97b8989a223a15e4af234accd0842bacf7c126af5a3aae759785e48',
    license: 'GPL-3.0-or-later (https://www.ffmpeg.org/legal.html)',
  },
};

async function sha256File(filePath) {
  const hash = crypto.createHash('sha256');
  const stream = fs.createReadStream(filePath);
  for await (const chunk of stream) {
    hash.update(chunk);
  }
  return hash.digest('hex').toLowerCase();
}

async function downloadWithChecksum(spec) {
  fs.mkdirSync(CACHE_DIR, { recursive: true });
  const archivePath = path.join(CACHE_DIR, spec.archiveName);

  if (fs.existsSync(archivePath)) {
    const existing = await sha256File(archivePath);
    if (existing === spec.sha256.toLowerCase()) {
      console.log(`[ok] Cached archive verified: ${spec.archiveName}`);
      return archivePath;
    }
    fs.unlinkSync(archivePath);
  }

  console.log(`[download] ${spec.name} -> ${spec.url}`);
  const partPath = `${archivePath}.part`;
  fs.rmSync(partPath, { force: true });

  try {
    execFileSync(
      'curl.exe',
      ['-fsSL', '--retry', '4', '--retry-delay', '2', '-A', 'CineTogether-Desktop-Build/2.0', '-o', partPath, spec.url],
      { stdio: 'inherit' },
    );
  } catch {
    const res = await fetch(spec.url, {
      headers: { 'User-Agent': 'CineTogether-Desktop-Build/2.0' },
    });
    if (!res.ok || !res.body) {
      throw new Error(`Failed downloading ${spec.url}: HTTP ${res.status}`);
    }
    await pipeline(res.body, fs.createWriteStream(partPath));
  }

  fs.renameSync(partPath, archivePath);
  const actualHash = await sha256File(archivePath);
  if (actualHash !== spec.sha256.toLowerCase()) {
    fs.unlinkSync(archivePath);
    throw new Error(
      `SHA-256 mismatch for ${spec.archiveName}: expected ${spec.sha256}, got ${actualHash}`,
    );
  }
  console.log(`[verified] ${spec.archiveName} sha256=${actualHash}`);
  return archivePath;
}

function safeRmDir(target) {
  try {
    fs.rmSync(target, { recursive: true, force: true, maxRetries: 6, retryDelay: 250 });
  } catch {
    // Non-fatal if Windows Defender briefly locks temp extracted folder
  }
}

function findFileRecursive(dir, filenameLower) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      const found = findFileRecursive(full, filenameLower);
      if (found) return found;
    } else if (entry.name.toLowerCase() === filenameLower) {
      return full;
    }
  }
  return null;
}

async function main() {
  if (process.platform !== 'win32') {
    console.log('Non-Windows platform detected; skipping win32-x64 native binary fetch.');
    return;
  }

  fs.mkdirSync(VENDOR_DIR, { recursive: true });

  const mpvExisted = fs.existsSync(path.join(VENDOR_DIR, 'mpv.exe'));
  const ffmpegExisted = fs.existsSync(path.join(VENDOR_DIR, 'ffmpeg.exe'));
  const ffprobeExisted = fs.existsSync(path.join(VENDOR_DIR, 'ffprobe.exe'));

  if (mpvExisted && ffmpegExisted && ffprobeExisted && fs.existsSync(NOTICES_PATH)) {
    console.log('[ok] All win32-x64 binaries already staged in', VENDOR_DIR);
    return;
  }

  // Extract mpv
  if (!mpvExisted) {
    const mpvArchive = await downloadWithChecksum(SOURCES.mpv);
    const extractDir = path.join(CACHE_DIR, 'mpv-extract');
    safeRmDir(extractDir);
    fs.mkdirSync(extractDir, { recursive: true });
    execFileSync('tar.exe', ['-xf', mpvArchive, '-C', extractDir], { stdio: 'inherit' });

    const mpvExe = findFileRecursive(extractDir, 'mpv.exe');
    if (!mpvExe) {
      throw new Error('mpv.exe was not found in extracted archive.');
    }
    const mpvSourceRoot = path.dirname(mpvExe);
    for (const item of fs.readdirSync(mpvSourceRoot, { withFileTypes: true })) {
      const src = path.join(mpvSourceRoot, item.name);
      const dst = path.join(VENDOR_DIR, item.name);
      if (item.isFile() && /\.(exe|dll|txt)$/i.test(item.name)) {
        fs.copyFileSync(src, dst);
      }
    }
    const d3d = findFileRecursive(extractDir, 'd3dcompiler_43.dll');
    if (d3d && !fs.existsSync(path.join(VENDOR_DIR, 'd3dcompiler_43.dll'))) {
      fs.copyFileSync(d3d, path.join(VENDOR_DIR, 'd3dcompiler_43.dll'));
    }
    safeRmDir(extractDir);
  }

  // Extract ffmpeg + ffprobe
  if (!ffmpegExisted || !ffprobeExisted) {
    const ffArchive = await downloadWithChecksum(SOURCES.ffmpeg);
    const extractDir = path.join(CACHE_DIR, 'ffmpeg-extract');
    safeRmDir(extractDir);
    fs.mkdirSync(extractDir, { recursive: true });
    execFileSync('tar.exe', ['-xf', ffArchive, '-C', extractDir], { stdio: 'inherit' });

    const ffmpegExe = findFileRecursive(extractDir, 'ffmpeg.exe');
    const ffprobeExe = findFileRecursive(extractDir, 'ffprobe.exe');
    const ffLicense = findFileRecursive(extractDir, 'license');
    if (!ffmpegExe || !ffprobeExe) {
      throw new Error('ffmpeg.exe or ffprobe.exe missing from archive.');
    }
    fs.copyFileSync(ffmpegExe, path.join(VENDOR_DIR, 'ffmpeg.exe'));
    fs.copyFileSync(ffprobeExe, path.join(VENDOR_DIR, 'ffprobe.exe'));
    if (ffLicense) {
      fs.copyFileSync(ffLicense, path.join(VENDOR_DIR, 'FFMPEG_LICENSE.txt'));
    }
    safeRmDir(extractDir);
  }

  const notices = [
    'CineTogether Desktop — Third-Party Native Multimedia Notices',
    '==============================================================',
    '',
    `1. ${SOURCES.mpv.name}`,
    `   Version: ${SOURCES.mpv.version}`,
    `   Source:  ${SOURCES.mpv.url}`,
    `   SHA-256: ${SOURCES.mpv.sha256}`,
    `   License: ${SOURCES.mpv.license}`,
    '',
    `2. ${SOURCES.ffmpeg.name}`,
    `   Version: ${SOURCES.ffmpeg.version}`,
    `   Source:  ${SOURCES.ffmpeg.url}`,
    `   SHA-256: ${SOURCES.ffmpeg.sha256}`,
    `   License: ${SOURCES.ffmpeg.license}`,
    '',
    'CineTogether launches these binaries locally as isolated subprocesses for',
    'personal playback and local inspection/compatibility processing.',
    '',
  ].join('\n');

  fs.writeFileSync(NOTICES_PATH, notices, 'utf8');
  console.log('[done] Verified native binaries staged at', VENDOR_DIR);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
