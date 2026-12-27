export interface ShortcutContext {
  isEditableTarget: boolean;
  isComposing: boolean;
  isSettingsOpen: boolean;
  isNativePlaybackTest: boolean;
  pushToTalkEnabled: boolean;
  canControlPlayback: boolean;
  isStreamMode: boolean;
}

export interface ShortcutHandlers {
  onPlayPause: () => void;
  onSeekDelta: (deltaSec: number) => void;
  onVolumeDelta: (delta: number) => void;
  onToggleFullscreen: () => void;
  onToggleMovieMute: () => void;
  onToggleCamera: () => void;
  onToggleMicrophone: () => void;
  onToggleBubblesHidden: () => void;
  onPushToTalkPress: () => void;
  onPushToTalkRelease: () => void;
}

export function isEditableEventTarget(target: EventTarget | null): boolean {
  if (!target || typeof target !== 'object') return false;
  const el = target as {
    tagName?: string;
    isContentEditable?: boolean;
    closest?: (sel: string) => unknown;
  };
  const tag = el.tagName?.toUpperCase();
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (el.isContentEditable) return true;
  if (typeof el.closest === 'function' && el.closest('[contenteditable="true"], [role="textbox"]')) {
    return true;
  }
  return false;
}

/**
 * Pure keydown dispatcher for unit testing and centralized keyboard handling.
 * Returns true when an action was handled and default behavior should be prevented.
 */
export function handleTheatreKeyDown(
  event: Pick<KeyboardEvent, 'code' | 'key' | 'repeat' | 'ctrlKey' | 'altKey' | 'metaKey' | 'isComposing'>,
  ctx: ShortcutContext,
  handlers: ShortcutHandlers,
): boolean {
  if (ctx.isEditableTarget || ctx.isComposing || event.isComposing) return false;
  if (event.ctrlKey || event.altKey || event.metaKey) return false;
  if (ctx.isSettingsOpen) return false;

  const keyLower = event.key.toLowerCase();

  // Push-to-Talk (S hold): operates regardless of playback mode/sync lock (even in Native Test)
  if (keyLower === 's' && ctx.pushToTalkEnabled) {
    if (event.repeat) return true;
    handlers.onPushToTalkPress();
    return true;
  }

  // Hidden visual bubble toggle (H): operates across all modes & fullscreen without repeat toggle
  if (keyLower === 'h') {
    if (event.repeat) return true;
    handlers.onToggleBubblesHidden();
    return true;
  }

  if (ctx.isNativePlaybackTest) return false;

  if (event.code === 'Space') {
    if (!ctx.canControlPlayback) return false;
    if (event.repeat) return true;
    handlers.onPlayPause();
    return true;
  }

  if (event.key === 'ArrowLeft') {
    if (!ctx.canControlPlayback) return false;
    handlers.onSeekDelta(-10);
    return true;
  }

  if (event.key === 'ArrowRight') {
    if (!ctx.canControlPlayback) return false;
    handlers.onSeekDelta(10);
    return true;
  }

  if (event.key === 'ArrowUp') {
    handlers.onVolumeDelta(0.08);
    return true;
  }

  if (event.key === 'ArrowDown') {
    handlers.onVolumeDelta(-0.08);
    return true;
  }

  if (keyLower === 'f') {
    if (event.repeat) return true;
    handlers.onToggleFullscreen();
    return true;
  }

  if (keyLower === 'm') {
    if (event.repeat) return true;
    handlers.onToggleMovieMute();
    return true;
  }

  if (keyLower === 'c') {
    if (event.repeat) return true;
    handlers.onToggleCamera();
    return true;
  }

  if (keyLower === 'v') {
    if (event.repeat) return true;
    handlers.onToggleMicrophone();
    return true;
  }

  return false;
}

export function handleTheatreKeyUp(
  event: Pick<KeyboardEvent, 'key'>,
  pushToTalkEnabled: boolean,
  onPushToTalkRelease: () => void,
): boolean {
  if (event.key.toLowerCase() === 's' && pushToTalkEnabled) {
    onPushToTalkRelease();
    return true;
  }
  return false;
}
