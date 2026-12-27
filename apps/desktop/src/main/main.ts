import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import {
  app,
  BrowserWindow,
  desktopCapturer,
  dialog,
  ipcMain,
  net,
  protocol,
  session,
  shell,
} from 'electron';
import type { EngineCapabilities } from '@cinetogether/media-engine';
import type {
  DesktopCaptureSourceItem,
  DesktopRuntimeStatus,
  DesktopSettings,
  OverlayBubbleRenderPayload,
} from '../shared/desktopContracts.js';
import { resolveDesktopBinaries, type ResolvedBinaries } from './binaryResolver.js';
import { FfmpegConversionManager, probeWithFfprobe } from './ffmpegService.js';
import { FileHandleRegistry } from './fileHandleRegistry.js';
import { computeNativeQuickFingerprint, NativeFullHashJob } from './fileHasher.js';
import {
  assertFiniteNonNegative,
  assertFiniteRange,
  assertOpaqueHandleId,
  DESKTOP_APP_ORIGIN,
  DEV_RENDERER_ORIGIN,
  isTrustedIpcOrigin,
} from './ipcSecurity.js';
import { NativeMpvEngine } from './nativeMpvEngine.js';
import { NativeOverlayManager } from './nativeOverlayWindow.js';
import { DesktopSettingsStore } from './settingsStore.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const IS_DEV = !app.isPackaged && Boolean(process.env.ELECTRON_START_URL || !fs.existsSync(path.resolve(__dirname, '../../renderer-dist/index.html')));

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'app',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      stream: true,
    },
  },
]);

let mainWindow: BrowserWindow | null = null;
let overlayManager: NativeOverlayManager | null = null;
let mpvEngine: NativeMpvEngine | null = null;
let settingsStore: DesktopSettingsStore;
let binaries: ResolvedBinaries;
let ffmpegManager: FfmpegConversionManager;
const fileRegistry = new FileHandleRegistry();
const hashJobs = new Map<string, NativeFullHashJob>();
let approvedCaptureSourceId: string | null = null;

function getVendorDir(): string {
  return path.resolve(__dirname, '..', '..', 'vendor', `${process.platform}-${process.arch}`);
}

function getRendererDistDir(): string {
  return path.resolve(__dirname, '..', '..', 'renderer-dist');
}

function getPreloadPath(): string {
  return path.resolve(__dirname, '..', 'preload', 'preload.cjs');
}

function getOverlayPreloadPath(): string {
  return path.resolve(__dirname, '..', 'preload', 'overlayPreload.cjs');
}

function getStartUrl(hashRoute = ''): string {
  if (IS_DEV) {
    const base = process.env.ELECTRON_START_URL || DEV_RENDERER_ORIGIN;
    return hashRoute ? `${base}/#${hashRoute}` : base;
  }
  return hashRoute ? `${DESKTOP_APP_ORIGIN}/index.html#${hashRoute}` : `${DESKTOP_APP_ORIGIN}/index.html`;
}

function assertTrustedEvent(event: Electron.IpcMainInvokeEvent | Electron.IpcMainEvent): void {
  const url = event.senderFrame?.url ?? event.sender.getURL();
  if (!isTrustedIpcOrigin(url, IS_DEV)) {
    throw new Error('Rejected IPC call from untrusted origin.');
  }
}

function buildNativeCapabilities(bin: ResolvedBinaries): EngineCapabilities {
  return {
    kind: 'native_mpv',
    available: bin.mpv.available,
    supportsHevc10Bit: bin.mpv.available,
    supportsAc3Dts: bin.mpv.available,
    supportsEmbeddedAssPgs: bin.mpv.available,
    supportsAudioTrackSwitching: bin.mpv.available,
    supportsSubDelay: bin.mpv.available,
    supportsAudioDelay: bin.mpv.available,
    unavailableReason: bin.mpv.available
      ? null
      : bin.mpv.blockedReason || 'mpv runtime is unavailable on this computer.',
  };
}

async function refreshResolvedBinaries(): Promise<ResolvedBinaries> {
  const cfg = settingsStore.getSettings();
  binaries = await resolveDesktopBinaries({
    resourcesPath: app.isPackaged ? process.resourcesPath : undefined,
    vendorDir: getVendorDir(),
    customMpvPath: cfg.mpvCustomPath,
    customFfmpegPath: cfg.ffmpegCustomPath,
    customFfprobePath: cfg.ffprobeCustomPath,
  });
  return binaries;
}

function ensureMpvEngine(): NativeMpvEngine {
  if (!binaries.mpv.available || !binaries.mpv.path) {
    throw new Error(
      binaries.mpv.blockedReason || 'Native mpv binary is not available on this computer.',
    );
  }
  if (!mpvEngine) {
    const cfg = settingsStore.getSettings();
    mpvEngine = new NativeMpvEngine({
      mpvPath: binaries.mpv.path,
      hwdec: cfg.hwdec,
      hdrMode: cfg.hdrMode,
    });
    mpvEngine.onEvent((ev) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('desktop:mpv-event', ev);
      }
    });
  }
  return mpvEngine;
}

function registerAppProtocol(): void {
  const distDir = getRendererDistDir();

  protocol.handle('app', async (request) => {
    const url = new URL(request.url);
    if (url.hostname !== 'cinetogether') {
      return new Response('Forbidden', { status: 403 });
    }

    // Serve only validated Mode B FFmpeg-converted handles from a dedicated scoped prefix
    if (url.pathname.startsWith('/__native-converted/')) {
      const handleId = url.pathname.slice('/__native-converted/'.length);
      try {
        assertOpaqueHandleId(handleId);
      } catch {
        return new Response('Invalid handle', { status: 400 });
      }
      const entry = fileRegistry.get(handleId);
      if (!entry || entry.kind !== 'converted') {
        return new Response('Not found', { status: 404 });
      }
      const stat = fs.statSync(entry.filePath);
      const rangeHeader = request.headers.get('range');
      if (rangeHeader) {
        const match = /bytes=(\d+)-(\d*)/.exec(rangeHeader);
        if (match) {
          const start = Number(match[1]);
          const end = match[2] ? Math.min(stat.size - 1, Number(match[2])) : stat.size - 1;
          if (start >= 0 && start <= end && start < stat.size) {
            const nodeStream = fs.createReadStream(entry.filePath, { start, end });
            return new Response(Readable.toWeb(nodeStream) as ReadableStream, {
              status: 206,
              headers: {
                'Content-Type': 'video/mp4',
                'Content-Range': `bytes ${start}-${end}/${stat.size}`,
                'Accept-Ranges': 'bytes',
                'Content-Length': String(end - start + 1),
              },
            });
          }
        }
      }
      const nodeStream = fs.createReadStream(entry.filePath);
      return new Response(Readable.toWeb(nodeStream) as ReadableStream, {
        status: 200,
        headers: {
          'Content-Type': 'video/mp4',
          'Accept-Ranges': 'bytes',
          'Content-Length': String(stat.size),
        },
      });
    }

    const reqPath = url.pathname === '/' ? 'index.html' : url.pathname.replace(/^\/+/, '');
    const resolved = path.resolve(distDir, reqPath);
    if (!resolved.startsWith(distDir) || !fs.existsSync(resolved) || fs.statSync(resolved).isDirectory()) {
      const indexHtml = path.join(distDir, 'index.html');
      return net.fetch(`file://${indexHtml}`);
    }
    return net.fetch(`file://${resolved}`);
  });
}

function setupSecurityHandlers(): void {
  const ses = session.defaultSession;

  ses.setPermissionCheckHandler((_wc, permission, requestingOrigin) => {
    const trusted = isTrustedIpcOrigin(requestingOrigin, IS_DEV);
    if (!trusted) return false;
    return (
      permission === 'media' ||
      permission === 'fullscreen' ||
      permission === 'display-capture' ||
      permission === 'clipboard-sanitized-write'
    );
  });

  ses.setPermissionRequestHandler((wc, permission, callback) => {
    if (!isTrustedIpcOrigin(wc.getURL(), IS_DEV)) {
      callback(false);
      return;
    }
    callback(
      permission === 'media' ||
        permission === 'fullscreen' ||
        permission === 'display-capture' ||
        permission === 'clipboard-sanitized-write',
    );
  });

  ses.setDisplayMediaRequestHandler(async (_request, callback) => {
    // Only allow display sharing after explicit in-app confirmation
    if (!approvedCaptureSourceId) {
      callback({});
      return;
    }
    const chosenId = approvedCaptureSourceId;
    approvedCaptureSourceId = null;

    const sources = await desktopCapturer.getSources({ types: ['screen', 'window'] });
    const match = sources.find((s) => s.id === chosenId);
    if (!match) {
      callback({});
      return;
    }
    callback({
      video: match,
      audio: process.platform === 'win32' ? 'loopback' : undefined,
    });
  });

  ses.webRequest.onHeadersReceived((details, callback) => {
    if (!IS_DEV && details.url.startsWith(DESKTOP_APP_ORIGIN)) {
      callback({
        responseHeaders: {
          ...details.responseHeaders,
          'Content-Security-Policy': [
            "default-src 'self' app://cinetogether; script-src 'self' app://cinetogether; style-src 'self' 'unsafe-inline' app://cinetogether; img-src 'self' data: blob: app://cinetogether; media-src 'self' blob: app://cinetogether; connect-src 'self' https: wss: http://localhost:* ws://localhost:* http://127.0.0.1:* ws://127.0.0.1:*; worker-src 'self' blob: app://cinetogether; object-src 'none'; frame-ancestors 'none';",
          ],
        },
      });
      return;
    }
    callback({ responseHeaders: details.responseHeaders });
  });
}

function createMainWindow(): void {
  const saved = settingsStore.getWindowBounds();
  const win = new BrowserWindow({
    x: saved?.x,
    y: saved?.y,
    width: saved?.width ?? 1280,
    height: saved?.height ?? 800,
    minWidth: 960,
    minHeight: 640,
    backgroundColor: '#09090d',
    title: 'CineTogether Desktop',
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      preload: getPreloadPath(),
    },
  });

  if (saved?.maximized) {
    win.maximize();
  }

  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\//i.test(url)) {
      void shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  win.webContents.on('will-navigate', (event, targetUrl) => {
    if (!isTrustedIpcOrigin(targetUrl, IS_DEV)) {
      event.preventDefault();
    }
  });

  const persistBounds = () => {
    if (win.isDestroyed()) return;
    const bounds = win.getNormalBounds();
    settingsStore.setWindowBounds({
      x: bounds.x,
      y: bounds.y,
      width: bounds.width,
      height: bounds.height,
      maximized: win.isMaximized(),
    });
  };

  win.on('resize', () => {
    persistBounds();
    overlayManager?.syncToActiveDisplay();
  });
  win.on('move', () => {
    persistBounds();
    overlayManager?.syncToActiveDisplay();
  });
  win.on('blur', () => {
    win.webContents.send('desktop:window-focus-lost');
    overlayManager?.handleAppBlur();
  });
  win.on('minimize', () => {
    win.webContents.send('desktop:window-focus-lost');
    overlayManager?.handleAppBlur();
  });
  win.on('focus', () => {
    overlayManager?.handleAppFocus();
  });
  win.on('closed', () => {
    mainWindow = null;
    overlayManager?.destroy();
    overlayManager = null;
  });

  overlayManager = new NativeOverlayManager(
    getOverlayPreloadPath(),
    getStartUrl('/native-overlay'),
    () => mainWindow,
    () => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('desktop:window-focus-lost');
      }
    },
  );

  void win.loadURL(getStartUrl());
  mainWindow = win;
}

function registerIpcHandlers(): void {
  ipcMain.handle('desktop:get-runtime-status', async (event): Promise<DesktopRuntimeStatus> => {
    assertTrustedEvent(event);
    const currentBins = await refreshResolvedBinaries();
    const cfg = settingsStore.getSettings();
    return {
      isDesktop: true,
      platform: process.platform,
      arch: process.arch,
      appVersion: app.getVersion(),
      serverUrl: cfg.serverUrl,
      mpv: currentBins.mpv,
      ffmpeg: currentBins.ffmpeg,
      ffprobe: currentBins.ffprobe,
      nativeEngineCapabilities: buildNativeCapabilities(currentBins),
    };
  });

  ipcMain.handle('desktop:get-settings', (event): DesktopSettings => {
    assertTrustedEvent(event);
    return settingsStore.getSettings();
  });

  ipcMain.handle(
    'desktop:update-settings',
    async (event, patch: Partial<DesktopSettings>): Promise<DesktopSettings> => {
      assertTrustedEvent(event);
      const next = settingsStore.updateSettings(patch ?? {});
      await refreshResolvedBinaries();
      return next;
    },
  );

  ipcMain.handle('desktop:pick-movie-file', async (event) => {
    assertTrustedEvent(event);
    if (!mainWindow) return null;
    const result = await dialog.showOpenDialog(mainWindow, {
      title: 'Select Local Movie File',
      properties: ['openFile'],
      filters: [
        {
          name: 'Video Files',
          extensions: ['mkv', 'mp4', 'mov', 'webm', 'm4v', 'avi', 'ts', 'm2ts', 'wmv'],
        },
        { name: 'All Files', extensions: ['*'] },
      ],
    });
    if (result.canceled || result.filePaths.length === 0) return null;
    const entry = fileRegistry.register(result.filePaths[0]!, 'movie');
    return {
      handleId: entry.handleId,
      fileName: entry.fileName,
      fileSize: entry.fileSize,
      mimeType: path.extname(entry.fileName).toLowerCase() === '.mp4' ? 'video/mp4' : '',
    };
  });

  ipcMain.handle('desktop:pick-subtitle-file', async (event) => {
    assertTrustedEvent(event);
    if (!mainWindow) return null;
    const result = await dialog.showOpenDialog(mainWindow, {
      title: 'Select Subtitle File',
      properties: ['openFile'],
      filters: [
        { name: 'Subtitles', extensions: ['srt', 'vtt', 'ass', 'ssa', 'sub'] },
      ],
    });
    if (result.canceled || result.filePaths.length === 0) return null;
    const entry = fileRegistry.register(result.filePaths[0]!, 'subtitle');
    return {
      handleId: entry.handleId,
      fileName: entry.fileName,
      fileSize: entry.fileSize,
      mimeType: 'text/plain',
    };
  });

  ipcMain.handle('desktop:probe-native-file', async (event, handleId: unknown) => {
    assertTrustedEvent(event);
    const id = assertOpaqueHandleId(handleId);
    const entry = fileRegistry.get(id);
    if (!entry) throw new Error('File handle expired or missing.');

    if (binaries.ffprobe.available && binaries.ffprobe.path) {
      return probeWithFfprobe({
        ffprobePath: binaries.ffprobe.path,
        filePath: entry.filePath,
        fileName: entry.fileName,
        fileSize: entry.fileSize,
      });
    }

    return {
      fileName: entry.fileName,
      fileSize: entry.fileSize,
      mimeType: '',
      duration: 0,
      width: 0,
      height: 0,
      codecCompatible: binaries.mpv.available,
      probeStatus: 'ready',
    };
  });

  ipcMain.handle('desktop:compute-quick-hash', async (event, handleId: unknown) => {
    assertTrustedEvent(event);
    const id = assertOpaqueHandleId(handleId);
    const entry = fileRegistry.get(id);
    if (!entry) throw new Error('File handle not found.');
    return computeNativeQuickFingerprint(entry.filePath);
  });

  ipcMain.handle('desktop:start-full-hash', (event, jobId: unknown, handleId: unknown) => {
    assertTrustedEvent(event);
    if (typeof jobId !== 'string' || !jobId) throw new Error('Invalid hash job ID.');
    const id = assertOpaqueHandleId(handleId);
    const entry = fileRegistry.get(id);
    if (!entry) throw new Error('File handle not found.');

    hashJobs.get(jobId)?.cancel();
    const job = new NativeFullHashJob(entry.filePath, entry.fileSize, {
      onProgress: (progress) =>
        mainWindow?.webContents.send('desktop:full-hash-event', {
          jobId,
          type: 'progress',
          progress,
        }),
      onStateChange: (state) =>
        mainWindow?.webContents.send('desktop:full-hash-event', {
          jobId,
          type: state,
        }),
      onComplete: (hash) => {
        hashJobs.delete(jobId);
        mainWindow?.webContents.send('desktop:full-hash-event', {
          jobId,
          type: 'complete',
          hash,
        });
      },
      onCancelled: () => {
        hashJobs.delete(jobId);
        mainWindow?.webContents.send('desktop:full-hash-event', {
          jobId,
          type: 'cancelled',
        });
      },
      onError: (message) => {
        hashJobs.delete(jobId);
        mainWindow?.webContents.send('desktop:full-hash-event', {
          jobId,
          type: 'error',
          message,
        });
      },
    });
    hashJobs.set(jobId, job);
    job.start();
  });

  ipcMain.handle('desktop:pause-full-hash', (event, jobId: unknown) => {
    assertTrustedEvent(event);
    if (typeof jobId === 'string') hashJobs.get(jobId)?.pause();
  });

  ipcMain.handle('desktop:resume-full-hash', (event, jobId: unknown) => {
    assertTrustedEvent(event);
    if (typeof jobId === 'string') hashJobs.get(jobId)?.resume();
  });

  ipcMain.handle('desktop:cancel-full-hash', (event, jobId: unknown) => {
    assertTrustedEvent(event);
    if (typeof jobId === 'string') hashJobs.get(jobId)?.cancel();
  });

  // --- mpv Engine IPC ---
  ipcMain.handle('desktop:mpv-init', async (event) => {
    assertTrustedEvent(event);
    await ensureMpvEngine().initialize();
  });

  ipcMain.handle(
    'desktop:mpv-load-file',
    async (
      event,
      params: {
        handleId: unknown;
        mediaGeneration: unknown;
        hwdec: 'auto-safe' | 'yes' | 'no';
        hdrMode: 'auto' | 'passthrough' | 'tonemap';
        showWindow?: boolean;
      },
    ) => {
      assertTrustedEvent(event);
      const id = assertOpaqueHandleId(params.handleId);
      const gen = assertFiniteNonNegative(params.mediaGeneration, 'mediaGeneration');
      const entry = fileRegistry.get(id);
      if (!entry) throw new Error('Movie handle not found.');

      let baseMeta = {
        fileName: entry.fileName,
        fileSize: entry.fileSize,
        mimeType: '',
        duration: 0,
        width: 0,
        height: 0,
        codecCompatible: true,
      };
      if (binaries.ffprobe.available && binaries.ffprobe.path) {
        try {
          baseMeta = await probeWithFfprobe({
            ffprobePath: binaries.ffprobe.path,
            filePath: entry.filePath,
            fileName: entry.fileName,
            fileSize: entry.fileSize,
          });
        } catch {
          // Proceed to mpv load even if ffprobe could not pre-inspect
        }
      }

      return ensureMpvEngine().loadFile({
        filePath: entry.filePath,
        initialMetadata: baseMeta,
        mediaGeneration: gen,
        hwdec: params.hwdec,
        hdrMode: params.hdrMode,
        showWindow: params.showWindow,
      });
    },
  );

  ipcMain.handle('desktop:mpv-play', (event) => {
    assertTrustedEvent(event);
    return ensureMpvEngine().play();
  });

  ipcMain.handle('desktop:mpv-pause', (event) => {
    assertTrustedEvent(event);
    return ensureMpvEngine().pause();
  });

  ipcMain.handle('desktop:mpv-seek', (event, pos: unknown) => {
    assertTrustedEvent(event);
    return ensureMpvEngine().seek(assertFiniteNonNegative(pos, 'position'));
  });

  ipcMain.handle('desktop:mpv-set-rate', (event, rate: unknown) => {
    assertTrustedEvent(event);
    return ensureMpvEngine().setPlaybackRate(assertFiniteRange(rate, 0.25, 4, 'rate'));
  });

  ipcMain.handle('desktop:mpv-set-volume', (event, vol: unknown) => {
    assertTrustedEvent(event);
    return ensureMpvEngine().setVolume(assertFiniteRange(vol, 0, 1, 'volume'));
  });

  ipcMain.handle('desktop:mpv-set-muted', (event, muted: unknown) => {
    assertTrustedEvent(event);
    return ensureMpvEngine().setMuted(Boolean(muted));
  });

  ipcMain.handle('desktop:mpv-select-audio', (event, idx: unknown) => {
    assertTrustedEvent(event);
    return ensureMpvEngine().selectAudioTrack(assertFiniteNonNegative(idx, 'trackIndex'));
  });

  ipcMain.handle('desktop:mpv-select-sub', (event, idx: unknown) => {
    assertTrustedEvent(event);
    return ensureMpvEngine().selectSubtitleTrack(
      idx === null ? null : assertFiniteNonNegative(idx, 'subTrackIndex'),
    );
  });

  ipcMain.handle('desktop:mpv-add-sub', (event, handleId: unknown) => {
    assertTrustedEvent(event);
    const id = assertOpaqueHandleId(handleId);
    const entry = fileRegistry.get(id);
    if (!entry || entry.kind !== 'subtitle') throw new Error('Subtitle handle not found.');
    return ensureMpvEngine().addExternalSubtitle(entry.filePath);
  });

  ipcMain.handle('desktop:mpv-audio-delay', (event, delay: unknown) => {
    assertTrustedEvent(event);
    return ensureMpvEngine().setAudioDelay(assertFiniteRange(delay, -30, 30, 'audioDelay'));
  });

  ipcMain.handle('desktop:mpv-sub-delay', (event, delay: unknown) => {
    assertTrustedEvent(event);
    return ensureMpvEngine().setSubtitleDelay(assertFiniteRange(delay, -30, 30, 'subDelay'));
  });

  ipcMain.handle('desktop:mpv-sub-visible', (event, visible: unknown) => {
    assertTrustedEvent(event);
    return ensureMpvEngine().setSubtitleVisible(Boolean(visible));
  });

  ipcMain.handle('desktop:mpv-get-state', (event) => {
    assertTrustedEvent(event);
    return mpvEngine ? mpvEngine.getState() : null;
  });

  ipcMain.handle('desktop:mpv-get-tracks', (event) => {
    assertTrustedEvent(event);
    const st = mpvEngine?.getState();
    return {
      audioTracks: st?.audioTracks ?? [],
      subtitleTracks: st?.subtitleTracks ?? [],
    };
  });

  ipcMain.handle('desktop:mpv-get-stats', (event) => {
    assertTrustedEvent(event);
    return mpvEngine ? mpvEngine.getState().stats : null;
  });

  ipcMain.handle('desktop:mpv-destroy', async (event) => {
    assertTrustedEvent(event);
    overlayManager?.setVisible(false);
    if (mpvEngine) {
      await mpvEngine.destroy();
      mpvEngine = null;
    }
  });

  // --- FFmpeg Conversion ---
  ipcMain.handle(
    'desktop:ffmpeg-convert',
    async (
      event,
      params: {
        handleId: unknown;
        strategy: 'remux' | 'audio_aac' | 'transcode_sdr' | 'transcode_hdr';
        audioTrackIndex?: number;
        subtitleTrackIndex?: number | null;
      },
    ) => {
      assertTrustedEvent(event);
      if (!binaries.ffmpeg.available || !binaries.ffmpeg.path) {
        throw new Error(binaries.ffmpeg.blockedReason || 'FFmpeg binary is unavailable.');
      }
      const id = assertOpaqueHandleId(params.handleId);
      const entry = fileRegistry.get(id);
      if (!entry) throw new Error('Source movie handle not found.');

      let durationSec = 0;
      if (binaries.ffprobe.available && binaries.ffprobe.path) {
        const probed = await probeWithFfprobe({
          ffprobePath: binaries.ffprobe.path,
          filePath: entry.filePath,
          fileName: entry.fileName,
          fileSize: entry.fileSize,
        }).catch(() => null);
        durationSec = probed?.duration ?? 0;
      }

      return ffmpegManager.startConversion({
        ffmpegPath: binaries.ffmpeg.path,
        inputPath: entry.filePath,
        inputFileName: entry.fileName,
        inputSize: entry.fileSize,
        inputMtimeMs: entry.mtimeMs,
        durationSec,
        strategy: params.strategy,
        audioTrackIndex: params.audioTrackIndex,
        subtitleTrackIndex: params.subtitleTrackIndex,
        onUpdate: (job) => {
          mainWindow?.webContents.send('desktop:conversion-event', job);
        },
        onCompletedFile: (outputPath) => {
          const registered = fileRegistry.register(outputPath, 'converted');
          return registered.handleId;
        },
      });
    },
  );

  ipcMain.handle('desktop:ffmpeg-cancel', (event, jobId: unknown) => {
    assertTrustedEvent(event);
    if (typeof jobId === 'string') ffmpegManager.cancelJob(jobId);
  });

  ipcMain.handle('desktop:get-converted-url', (event, handleId: unknown) => {
    assertTrustedEvent(event);
    const id = assertOpaqueHandleId(handleId);
    const entry = fileRegistry.get(id);
    if (!entry || entry.kind !== 'converted') return null;
    return `${DESKTOP_APP_ORIGIN}/__native-converted/${id}`;
  });

  // --- Mode C Desktop Capture ---
  ipcMain.handle('desktop:list-capture-sources', async (event): Promise<DesktopCaptureSourceItem[]> => {
    assertTrustedEvent(event);
    const sources = await desktopCapturer.getSources({
      types: ['screen', 'window'],
      thumbnailSize: { width: 320, height: 180 },
      fetchWindowIcons: false,
    });
    return sources.map((s) => ({
      id: s.id,
      name: s.name,
      kind: s.id.startsWith('screen:') ? 'screen' : 'window',
      thumbnailDataUrl: s.thumbnail.toDataURL(),
      displayId: s.display_id || undefined,
    }));
  });

  ipcMain.handle('desktop:confirm-capture-source', (event, sourceId: unknown) => {
    assertTrustedEvent(event);
    if (typeof sourceId !== 'string' || !sourceId) return false;
    approvedCaptureSourceId = sourceId;
    return true;
  });

  // --- Overlay & Fullscreen Coordination ---
  ipcMain.handle('desktop:overlay-set-visible', (event, visible: unknown) => {
    assertTrustedEvent(event);
    overlayManager?.setVisible(Boolean(visible));
  });

  ipcMain.on('desktop:overlay-set-interactive', (event, interactive: unknown) => {
    assertTrustedEvent(event);
    overlayManager?.setInteractive(Boolean(interactive));
  });

  ipcMain.on('desktop:overlay-sync-state', (event, payload: OverlayBubbleRenderPayload) => {
    assertTrustedEvent(event);
    overlayManager?.sendState(payload);
  });

  ipcMain.on('desktop:overlay-action', (event, action: unknown) => {
    assertTrustedEvent(event);
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('desktop:overlay-action', action);
    }
  });

  ipcMain.handle('desktop:set-fullscreen', (event, fullscreen: unknown) => {
    assertTrustedEvent(event);
    mainWindow?.setFullScreen(Boolean(fullscreen));
  });
}

async function cleanupOnExit(): Promise<void> {
  for (const job of hashJobs.values()) {
    job.cancel();
  }
  hashJobs.clear();
  ffmpegManager?.cancelAll();
  overlayManager?.destroy();
  if (mpvEngine) {
    await mpvEngine.destroy().catch(() => undefined);
    mpvEngine = null;
  }
  fileRegistry.clear();
}

app.whenReady().then(async () => {
  settingsStore = new DesktopSettingsStore(
    path.join(app.getPath('userData'), 'cinetogether-desktop-settings.json'),
  );
  ffmpegManager = new FfmpegConversionManager(
    path.join(app.getPath('temp'), 'cinetogether-conversion-cache'),
  );
  await refreshResolvedBinaries();

  if (!IS_DEV) {
    registerAppProtocol();
  }
  setupSecurityHandlers();
  registerIpcHandlers();
  createMainWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createMainWindow();
    }
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

let didCleanup = false;
app.on('before-quit', (event) => {
  if (didCleanup) return;
  event.preventDefault();
  didCleanup = true;
  void cleanupOnExit().finally(() => {
    app.quit();
  });
});
