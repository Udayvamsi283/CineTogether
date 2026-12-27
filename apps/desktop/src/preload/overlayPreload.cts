import { contextBridge, ipcRenderer } from 'electron';

const overlayApi = {
  setOverlayInteractive: (interactive: boolean) =>
    ipcRenderer.send('desktop:overlay-set-interactive', interactive),
  onOverlayState: (cb: (payload: unknown) => void) => {
    const handler = (_e: Electron.IpcRendererEvent, payload: unknown) => cb(payload);
    ipcRenderer.on('desktop:overlay-state', handler);
    return () => ipcRenderer.removeListener('desktop:overlay-state', handler);
  },
  emitOverlayAction: (action: unknown) => ipcRenderer.send('desktop:overlay-action', action),
  onWindowFocusLost: (cb: () => void) => {
    const handler = () => cb();
    ipcRenderer.on('desktop:window-focus-lost', handler);
    return () => ipcRenderer.removeListener('desktop:window-focus-lost', handler);
  },
};

contextBridge.exposeInMainWorld('cinetogetherDesktop', overlayApi);
