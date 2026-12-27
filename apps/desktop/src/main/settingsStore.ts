import fs from 'node:fs';
import path from 'node:path';
import type { DesktopSettings } from '../shared/desktopContracts.js';

export interface PersistedDesktopData {
  settings: DesktopSettings;
  windowBounds?: {
    x?: number;
    y?: number;
    width: number;
    height: number;
    maximized?: boolean;
  };
}

const DEFAULT_SETTINGS: DesktopSettings = {
  serverUrl: process.env.CINETOGETHER_SERVER_URL?.trim() || 'http://localhost:3001',
  playbackEnginePreference: 'auto',
  hwdec: 'auto-safe',
  hdrMode: 'auto',
  mpvCustomPath: '',
  ffmpegCustomPath: '',
  ffprobeCustomPath: '',
};

export function sanitizeServerUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return 'http://localhost:3001';
  const parsed = new URL(trimmed);
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('Server URL must use https:// or http://');
  }
  return parsed.toString().replace(/\/+$/, '');
}

export class DesktopSettingsStore {
  private data: PersistedDesktopData = {
    settings: { ...DEFAULT_SETTINGS },
  };

  constructor(private readonly filePath: string) {
    this.load();
  }

  private load(): void {
    try {
      if (!fs.existsSync(this.filePath)) return;
      const raw = JSON.parse(fs.readFileSync(this.filePath, 'utf8')) as Partial<PersistedDesktopData>;
      if (raw.settings) {
        this.data.settings = {
          ...DEFAULT_SETTINGS,
          ...raw.settings,
          serverUrl: raw.settings.serverUrl
            ? sanitizeServerUrl(raw.settings.serverUrl)
            : DEFAULT_SETTINGS.serverUrl,
        };
      }
      if (raw.windowBounds) {
        this.data.windowBounds = raw.windowBounds;
      }
    } catch {
      // Fall back safely to defaults on corrupted settings JSON
    }
  }

  private save(): void {
    try {
      fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
      fs.writeFileSync(this.filePath, JSON.stringify(this.data, null, 2), 'utf8');
    } catch {
      // Ignore transient write errors
    }
  }

  getSettings(): DesktopSettings {
    return { ...this.data.settings };
  }

  updateSettings(patch: Partial<DesktopSettings>): DesktopSettings {
    const next: DesktopSettings = { ...this.data.settings };
    if (patch.serverUrl !== undefined) {
      next.serverUrl = sanitizeServerUrl(patch.serverUrl);
    }
    if (
      patch.playbackEnginePreference === 'auto' ||
      patch.playbackEnginePreference === 'native_mpv' ||
      patch.playbackEnginePreference === 'browser'
    ) {
      next.playbackEnginePreference = patch.playbackEnginePreference;
    }
    if (patch.hwdec === 'auto-safe' || patch.hwdec === 'yes' || patch.hwdec === 'no') {
      next.hwdec = patch.hwdec;
    }
    if (patch.hdrMode === 'auto' || patch.hdrMode === 'passthrough' || patch.hdrMode === 'tonemap') {
      next.hdrMode = patch.hdrMode;
    }
    if (typeof patch.mpvCustomPath === 'string') {
      next.mpvCustomPath = patch.mpvCustomPath.trim();
    }
    if (typeof patch.ffmpegCustomPath === 'string') {
      next.ffmpegCustomPath = patch.ffmpegCustomPath.trim();
    }
    if (typeof patch.ffprobeCustomPath === 'string') {
      next.ffprobeCustomPath = patch.ffprobeCustomPath.trim();
    }

    this.data.settings = next;
    this.save();
    return { ...next };
  }

  getWindowBounds(): PersistedDesktopData['windowBounds'] | undefined {
    return this.data.windowBounds;
  }

  setWindowBounds(bounds: NonNullable<PersistedDesktopData['windowBounds']>): void {
    this.data.windowBounds = bounds;
    this.save();
  }
}
