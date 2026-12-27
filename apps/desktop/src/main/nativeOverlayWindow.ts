import { BrowserWindow, screen } from 'electron';
import type { OverlayBubbleRenderPayload } from '../shared/desktopContracts.js';

/**
 * Manages the optional transparent frameless Electron overlay window used when
 * native mpv renders outside Chromium's DOM surface (so circular webcam bubbles,
 * Push-to-Talk indicator, and fullscreen communication controls remain visible
 * and interactive while empty video regions stay click-through).
 */
export class NativeOverlayManager {
  private overlayWin: BrowserWindow | null = null;
  private visibleRequested = false;

  constructor(
    private readonly preloadPath: string,
    private readonly overlayUrl: string,
    private readonly getMainWindow: () => BrowserWindow | null,
    private readonly onFocusCleared: () => void,
  ) {}

  ensureCreated(): BrowserWindow {
    if (this.overlayWin && !this.overlayWin.isDestroyed()) {
      return this.overlayWin;
    }

    const mainWin = this.getMainWindow();
    const display = mainWin
      ? screen.getDisplayMatching(mainWin.getBounds())
      : screen.getPrimaryDisplay();

    const win = new BrowserWindow({
      parent: mainWin ?? undefined,
      x: display.workArea.x,
      y: display.workArea.y,
      width: display.workArea.width,
      height: display.workArea.height,
      transparent: true,
      frame: false,
      hasShadow: false,
      skipTaskbar: true,
      resizable: false,
      show: false,
      backgroundColor: '#00000000',
      webPreferences: {
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        webSecurity: true,
        preload: this.preloadPath,
      },
    });

    win.setIgnoreMouseEvents(true, { forward: true });

    win.on('blur', () => {
      // Never leave overlay topmost or Push-to-Talk held when focus leaves CineTogether
      const mainFocused = mainWin && !mainWin.isDestroyed() && mainWin.isFocused();
      if (!mainFocused) {
        this.onFocusCleared();
      }
    });

    win.on('closed', () => {
      this.overlayWin = null;
    });

    void win.loadURL(this.overlayUrl);
    this.overlayWin = win;
    return win;
  }

  setVisible(visible: boolean): void {
    this.visibleRequested = visible;
    if (!visible) {
      if (this.overlayWin && !this.overlayWin.isDestroyed()) {
        this.overlayWin.setAlwaysOnTop(false);
        this.overlayWin.hide();
      }
      return;
    }

    const win = this.ensureCreated();
    this.syncToActiveDisplay();
    win.setAlwaysOnTop(true, 'floating');
    win.showInactive();
  }

  syncToActiveDisplay(): void {
    if (!this.overlayWin || this.overlayWin.isDestroyed()) return;
    const mainWin = this.getMainWindow();
    const display = mainWin
      ? screen.getDisplayMatching(mainWin.getBounds())
      : screen.getPrimaryDisplay();
    const bounds = display.bounds;
    this.overlayWin.setBounds(bounds);
  }

  setInteractive(interactive: boolean): void {
    if (!this.overlayWin || this.overlayWin.isDestroyed()) return;
    if (interactive) {
      this.overlayWin.setIgnoreMouseEvents(false);
    } else {
      this.overlayWin.setIgnoreMouseEvents(true, { forward: true });
    }
  }

  sendState(payload: OverlayBubbleRenderPayload): void {
    if (!this.visibleRequested) return;
    if (!this.overlayWin || this.overlayWin.isDestroyed()) return;
    this.overlayWin.webContents.send('desktop:overlay-state', payload);
  }

  handleAppBlur(): void {
    if (this.overlayWin && !this.overlayWin.isDestroyed()) {
      this.overlayWin.setAlwaysOnTop(false);
    }
    this.onFocusCleared();
  }

  handleAppFocus(): void {
    if (this.visibleRequested && this.overlayWin && !this.overlayWin.isDestroyed()) {
      this.overlayWin.setAlwaysOnTop(true, 'floating');
    }
  }

  destroy(): void {
    this.visibleRequested = false;
    if (this.overlayWin && !this.overlayWin.isDestroyed()) {
      this.overlayWin.close();
    }
    this.overlayWin = null;
  }
}
