import { contextBridge, ipcRenderer } from 'electron';
import type { DesktopBridgeApi } from '../shared/desktopContracts.js';

const desktopBridge: DesktopBridgeApi = {
  getRuntimeStatus: () => ipcRenderer.invoke('desktop:get-runtime-status'),
  getSettings: () => ipcRenderer.invoke('desktop:get-settings'),
  updateSettings: (patch) => ipcRenderer.invoke('desktop:update-settings', patch),

  pickMovieFile: () => ipcRenderer.invoke('desktop:pick-movie-file'),
  pickSubtitleFile: () => ipcRenderer.invoke('desktop:pick-subtitle-file'),
  probeNativeFile: (handleId) => ipcRenderer.invoke('desktop:probe-native-file', handleId),
  computeQuickHash: (handleId) => ipcRenderer.invoke('desktop:compute-quick-hash', handleId),
  startFullHash: (jobId, handleId) => ipcRenderer.invoke('desktop:start-full-hash', jobId, handleId),
  pauseFullHash: (jobId) => ipcRenderer.invoke('desktop:pause-full-hash', jobId),
  resumeFullHash: (jobId) => ipcRenderer.invoke('desktop:resume-full-hash', jobId),
  cancelFullHash: (jobId) => ipcRenderer.invoke('desktop:cancel-full-hash', jobId),
  onFullHashEvent: (cb) => {
    const handler = (_e: Electron.IpcRendererEvent, payload: Parameters<typeof cb>[0]) => cb(payload);
    ipcRenderer.on('desktop:full-hash-event', handler);
    return () => ipcRenderer.removeListener('desktop:full-hash-event', handler);
  },

  mpvInitialize: () => ipcRenderer.invoke('desktop:mpv-init'),
  mpvLoadFile: (params) => ipcRenderer.invoke('desktop:mpv-load-file', params),
  mpvPlay: () => ipcRenderer.invoke('desktop:mpv-play'),
  mpvPause: () => ipcRenderer.invoke('desktop:mpv-pause'),
  mpvSeek: (pos) => ipcRenderer.invoke('desktop:mpv-seek', pos),
  mpvSetRate: (rate) => ipcRenderer.invoke('desktop:mpv-set-rate', rate),
  mpvSetVolume: (vol) => ipcRenderer.invoke('desktop:mpv-set-volume', vol),
  mpvSetMuted: (muted) => ipcRenderer.invoke('desktop:mpv-set-muted', muted),
  mpvSelectAudioTrack: (idx) => ipcRenderer.invoke('desktop:mpv-select-audio', idx),
  mpvSelectSubtitleTrack: (idx) => ipcRenderer.invoke('desktop:mpv-select-sub', idx),
  mpvAddExternalSubtitle: (handleId) => ipcRenderer.invoke('desktop:mpv-add-sub', handleId),
  mpvSetAudioDelay: (delay) => ipcRenderer.invoke('desktop:mpv-audio-delay', delay),
  mpvSetSubtitleDelay: (delay) => ipcRenderer.invoke('desktop:mpv-sub-delay', delay),
  mpvSetSubtitleVisible: (visible) => ipcRenderer.invoke('desktop:mpv-sub-visible', visible),
  mpvGetState: () => ipcRenderer.invoke('desktop:mpv-get-state'),
  mpvGetTracks: () => ipcRenderer.invoke('desktop:mpv-get-tracks'),
  mpvGetStats: () => ipcRenderer.invoke('desktop:mpv-get-stats'),
  mpvDestroy: () => ipcRenderer.invoke('desktop:mpv-destroy'),
  onMpvEvent: (cb) => {
    const handler = (_e: Electron.IpcRendererEvent, payload: Parameters<typeof cb>[0]) => cb(payload);
    ipcRenderer.on('desktop:mpv-event', handler);
    return () => ipcRenderer.removeListener('desktop:mpv-event', handler);
  },

  ffmpegStartConversion: (params) => ipcRenderer.invoke('desktop:ffmpeg-convert', params),
  ffmpegCancelConversion: (jobId) => ipcRenderer.invoke('desktop:ffmpeg-cancel', jobId),
  onConversionEvent: (cb) => {
    const handler = (_e: Electron.IpcRendererEvent, payload: Parameters<typeof cb>[0]) => cb(payload);
    ipcRenderer.on('desktop:conversion-event', handler);
    return () => ipcRenderer.removeListener('desktop:conversion-event', handler);
  },
  getConvertedFileUrl: (handleId) => ipcRenderer.invoke('desktop:get-converted-url', handleId),

  listCaptureSources: () => ipcRenderer.invoke('desktop:list-capture-sources'),
  confirmCaptureSource: (sourceId) => ipcRenderer.invoke('desktop:confirm-capture-source', sourceId),

  syncOverlayState: (payload) => ipcRenderer.send('desktop:overlay-sync-state', payload),
  setOverlayVisible: (visible) => ipcRenderer.invoke('desktop:overlay-set-visible', visible),
  setOverlayInteractive: (interactive) =>
    ipcRenderer.send('desktop:overlay-set-interactive', interactive),
  onOverlayState: (cb) => {
    const handler = (_e: Electron.IpcRendererEvent, payload: Parameters<typeof cb>[0]) => cb(payload);
    ipcRenderer.on('desktop:overlay-state', handler);
    return () => ipcRenderer.removeListener('desktop:overlay-state', handler);
  },
  emitOverlayAction: (action) => ipcRenderer.send('desktop:overlay-action', action),
  onOverlayAction: (cb) => {
    const handler = (_e: Electron.IpcRendererEvent, payload: Parameters<typeof cb>[0]) => cb(payload);
    ipcRenderer.on('desktop:overlay-action', handler);
    return () => ipcRenderer.removeListener('desktop:overlay-action', handler);
  },
  setFullscreenMode: (fs) => ipcRenderer.invoke('desktop:set-fullscreen', fs),
  onWindowFocusLost: (cb) => {
    const handler = () => cb();
    ipcRenderer.on('desktop:window-focus-lost', handler);
    return () => ipcRenderer.removeListener('desktop:window-focus-lost', handler);
  },
};

contextBridge.exposeInMainWorld('cinetogetherDesktop', desktopBridge);
