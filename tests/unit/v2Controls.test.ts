import { describe, expect, it, vi } from 'vitest';
import { selectPlaybackEngine } from '@cinetogether/media-engine';
import {
  BUBBLE_CONSTRAINTS,
  clampBubbleSize,
  getMaxBubbleSize,
  scaleBubbleAroundCenter,
} from '@/lib/playback/bubbleConstraints';
import {
  handleTheatreKeyDown,
  handleTheatreKeyUp,
  isEditableEventTarget,
  type ShortcutContext,
  type ShortcutHandlers,
} from '@/lib/playback/shortcutController';
import { useMediaStore } from '@/stores/useMediaStore';
import { useUiStore } from '@/stores/useUiStore';

function createHandlers(): {
  handlers: ShortcutHandlers;
  calls: Record<keyof ShortcutHandlers, ReturnType<typeof vi.fn>>;
} {
  const calls = {
    onPlayPause: vi.fn(),
    onSeekDelta: vi.fn(),
    onVolumeDelta: vi.fn(),
    onToggleFullscreen: vi.fn(),
    onToggleMovieMute: vi.fn(),
    onToggleCamera: vi.fn(),
    onToggleMicrophone: vi.fn(),
    onToggleBubblesHidden: vi.fn(),
    onPushToTalkPress: vi.fn(),
    onPushToTalkRelease: vi.fn(),
  };
  return { handlers: calls, calls };
}

function makeCtx(overrides: Partial<ShortcutContext> = {}): ShortcutContext {
  return {
    isEditableTarget: false,
    isComposing: false,
    isSettingsOpen: false,
    isNativePlaybackTest: false,
    pushToTalkEnabled: false,
    canControlPlayback: true,
    isStreamMode: false,
    ...overrides,
  };
}

describe('Media engine selection policy', () => {
  const capsAvailable = {
    engine: 'native_mpv' as const,
    available: true,
    supportsHardwareDecoding: true,
    supportsHdrPassthrough: true,
    supportsHdrToneMapping: true,
    supportsSubtitleDelay: true,
    supportsAudioDelay: true,
    supportsTrackSelection: true,
  };
  const browserCaps = {
    ...capsAvailable,
    engine: 'browser' as const,
    supportsHardwareDecoding: false,
    supportsHdrPassthrough: false,
    supportsHdrToneMapping: false,
  };

  it('prefers native_mpv in auto mode when desktop engine is available', () => {
    const res = selectPlaybackEngine({
      preference: 'auto',
      nativeAvailable: true,
      browserCapabilities: browserCaps,
      nativeCapabilities: capsAvailable,
    });
    expect(res.chosen).toBe('native_mpv');
  });

  it('respects explicit browser preference even on desktop', () => {
    const res = selectPlaybackEngine({
      preference: 'browser',
      nativeAvailable: true,
      browserCapabilities: browserCaps,
      nativeCapabilities: capsAvailable,
    });
    expect(res.chosen).toBe('browser');
  });

  it('falls back to browser cleanly when native_mpv is unavailable', () => {
    const res = selectPlaybackEngine({
      preference: 'native_mpv',
      nativeAvailable: false,
      browserCapabilities: browserCaps,
      nativeCapabilities: {
        ...capsAvailable,
        available: false,
        unavailableReason: 'mpv blocked',
      },
    });
    expect(res.chosen).toBe('browser');
    expect(res.reason).toContain('mpv blocked');
  });
});

describe('Keyboard shortcut controller (Push-to-Talk, Hidden Bubbles, Theatre)', () => {
  it('triggers push-to-talk once on S keydown, ignores key repeat, and releases on keyup', () => {
    const { handlers, calls } = createHandlers();
    const ctx = makeCtx({ pushToTalkEnabled: true });

    const first = handleTheatreKeyDown(
      { code: 'KeyS', key: 's', repeat: false, ctrlKey: false, altKey: false, metaKey: false, isComposing: false },
      ctx,
      handlers,
    );
    const repeated = handleTheatreKeyDown(
      { code: 'KeyS', key: 's', repeat: true, ctrlKey: false, altKey: false, metaKey: false, isComposing: false },
      ctx,
      handlers,
    );
    const released = handleTheatreKeyUp({ key: 'S' }, true, handlers.onPushToTalkRelease);

    expect(first).toBe(true);
    expect(repeated).toBe(true);
    expect(released).toBe(true);
    expect(calls.onPushToTalkPress).toHaveBeenCalledTimes(1);
    expect(calls.onPushToTalkRelease).toHaveBeenCalledTimes(1);
  });

  it('does not trigger S push-to-talk when Movie Mode Microphone is disabled', () => {
    const { handlers, calls } = createHandlers();
    const handled = handleTheatreKeyDown(
      { code: 'KeyS', key: 's', repeat: false, ctrlKey: false, altKey: false, metaKey: false, isComposing: false },
      makeCtx({ pushToTalkEnabled: false }),
      handlers,
    );
    expect(handled).toBe(false);
    expect(calls.onPushToTalkPress).not.toHaveBeenCalled();
  });

  it('toggles visual bubbles on H without OS key-repeat flicker', () => {
    const { handlers, calls } = createHandlers();
    const ctx = makeCtx({ isNativePlaybackTest: true, canControlPlayback: false });

    expect(
      handleTheatreKeyDown(
        { code: 'KeyH', key: 'H', repeat: false, ctrlKey: false, altKey: false, metaKey: false, isComposing: false },
        ctx,
        handlers,
      ),
    ).toBe(true);
    expect(
      handleTheatreKeyDown(
        { code: 'KeyH', key: 'h', repeat: true, ctrlKey: false, altKey: false, metaKey: false, isComposing: false },
        ctx,
        handlers,
      ),
    ).toBe(true);
    expect(calls.onToggleBubblesHidden).toHaveBeenCalledTimes(1);
  });

  it('suppresses S, H, and playback shortcuts inside editable fields, IME, modifiers, or settings', () => {
    const { handlers, calls } = createHandlers();

    expect(
      handleTheatreKeyDown(
        { code: 'KeyS', key: 's', repeat: false, ctrlKey: false, altKey: false, metaKey: false, isComposing: false },
        makeCtx({ pushToTalkEnabled: true, isEditableTarget: true }),
        handlers,
      ),
    ).toBe(false);

    expect(
      handleTheatreKeyDown(
        { code: 'KeyH', key: 'h', repeat: false, ctrlKey: true, altKey: false, metaKey: false, isComposing: false },
        makeCtx(),
        handlers,
      ),
    ).toBe(false);

    expect(
      handleTheatreKeyDown(
        { code: 'KeyH', key: 'h', repeat: false, ctrlKey: false, altKey: false, metaKey: false, isComposing: true },
        makeCtx(),
        handlers,
      ),
    ).toBe(false);

    expect(
      handleTheatreKeyDown(
        { code: 'Space', key: ' ', repeat: false, ctrlKey: false, altKey: false, metaKey: false, isComposing: false },
        makeCtx({ isSettingsOpen: true }),
        handlers,
      ),
    ).toBe(false);

    expect(calls.onPushToTalkPress).not.toHaveBeenCalled();
    expect(calls.onToggleBubblesHidden).not.toHaveBeenCalled();
    expect(calls.onPlayPause).not.toHaveBeenCalled();

    expect(isEditableEventTarget({ tagName: 'TEXTAREA' } as unknown as EventTarget)).toBe(true);
    expect(isEditableEventTarget({ tagName: 'INPUT' } as unknown as EventTarget)).toBe(true);
    expect(isEditableEventTarget({ tagName: 'DIV', isContentEditable: true } as unknown as EventTarget)).toBe(true);
    expect(isEditableEventTarget({ tagName: 'BUTTON' } as unknown as EventTarget)).toBe(false);
  });

  it('respects playback control permission on Space/Arrows while still letting camera/mic/fullscreen work', () => {
    const { handlers, calls } = createHandlers();
    const guestCtx = makeCtx({ canControlPlayback: false });

    expect(
      handleTheatreKeyDown(
        { code: 'Space', key: ' ', repeat: false, ctrlKey: false, altKey: false, metaKey: false, isComposing: false },
        guestCtx,
        handlers,
      ),
    ).toBe(false);
    expect(
      handleTheatreKeyDown(
        { code: 'ArrowRight', key: 'ArrowRight', repeat: false, ctrlKey: false, altKey: false, metaKey: false, isComposing: false },
        guestCtx,
        handlers,
      ),
    ).toBe(false);
    expect(
      handleTheatreKeyDown(
        { code: 'KeyC', key: 'c', repeat: false, ctrlKey: false, altKey: false, metaKey: false, isComposing: false },
        guestCtx,
        handlers,
      ),
    ).toBe(true);

    expect(calls.onPlayPause).not.toHaveBeenCalled();
    expect(calls.onSeekDelta).not.toHaveBeenCalled();
    expect(calls.onToggleCamera).toHaveBeenCalledTimes(1);
  });
});

describe('Flexible webcam bubble sizing & center-preserving wheel scale', () => {
  it('removes the old 260px limit on large viewports and clamps cleanly', () => {
    const largeBounds = { width: 1920, height: 1080 };
    const maxLarge = getMaxBubbleSize(largeBounds);
    expect(maxLarge).toBeGreaterThan(800);
    expect(clampBubbleSize(480, largeBounds)).toBe(480);
    expect(clampBubbleSize(30, largeBounds)).toBe(BUBBLE_CONSTRAINTS.MIN_SIZE);
    expect(clampBubbleSize(5000, largeBounds)).toBe(maxLarge);
  });

  it('scales bubble smoothly around its center while respecting viewport padding', () => {
    const bounds = { width: 1280, height: 720 };
    const initial = { xRatio: 0.5, yRatio: 0.5, size: 124 };
    const resized = scaleBubbleAroundCenter(initial, 360, bounds);
    expect(resized.size).toBe(360);
    expect(resized.xRatio).toBeGreaterThanOrEqual(0);
    expect(resized.xRatio).toBeLessThanOrEqual(1);
    expect(resized.yRatio).toBeGreaterThanOrEqual(0);
    expect(resized.yRatio).toBeLessThanOrEqual(1);
  });
});

describe('Zustand V2 media & UI stores', () => {
  it('keeps bubblesGloballyHidden separate from individual hiddenBubbleIds', () => {
    useUiStore.getState().setBubbleHidden('remote', true);
    const nextHidden = useUiStore.getState().toggleBubblesGloballyHidden();
    expect(nextHidden).toBe(true);
    expect(useUiStore.getState().hiddenBubbleIds.remote).toBe(true);

    const restored = useUiStore.getState().toggleBubblesGloballyHidden();
    expect(restored).toBe(false);
    expect(useUiStore.getState().hiddenBubbleIds.remote).toBe(true);
  });

  it('resets transient PTT state cleanly in useMediaStore', () => {
    useMediaStore.getState().setMicEnabled(true);
    useMediaStore.getState().setPushToTalkKeyHeld(true);
    expect(useMediaStore.getState().pushToTalkKeyHeld).toBe(true);
    useMediaStore.getState().resetMediaStates();
    expect(useMediaStore.getState().pushToTalkKeyHeld).toBe(false);
    expect(useMediaStore.getState().micEnabled).toBe(false);
  });
});
