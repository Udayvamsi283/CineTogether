import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Mic, MicOff, Radio, Video, VideoOff } from 'lucide-react';
import { roomController } from '@/services/roomController';
import { useMediaStore } from '@/stores/useMediaStore';
import { useUiStore } from '@/stores/useUiStore';

interface FullscreenCommsToolbarProps {
  active: boolean;
  containerRef: React.RefObject<HTMLElement | null>;
}

/**
 * Unobtrusive floating communication toolbar shown during Fullscreen or Theatre mode.
 * Appears immediately on mouse movement or keyboard focus and hides smoothly after 3s of inactivity.
 */
export const FullscreenCommsToolbar: React.FC<FullscreenCommsToolbarProps> = ({
  active,
  containerRef,
}) => {
  const cameraEnabled = useMediaStore((s) => s.cameraEnabled);
  const micEnabled = useMediaStore((s) => s.micEnabled);
  const effectiveMic = useMediaStore((s) => s.effectiveMicrophoneEnabled);
  const pttHeld = useMediaStore((s) => s.pushToTalkKeyHeld);
  const pushToTalkEnabled = useUiStore((s) => s.pushToTalkEnabled);
  const settingsOpen = useUiStore((s) => s.settingsOpen);

  const [inactiveHidden, setInactiveHidden] = useState(false);
  const [hoveredOrFocused, setHoveredOrFocused] = useState(false);
  const hideTimerRef = useRef<number | null>(null);

  const clearHideTimer = () => {
    if (hideTimerRef.current !== null) {
      window.clearTimeout(hideTimerRef.current);
      hideTimerRef.current = null;
    }
  };

  const scheduleHideTimer = useCallback(() => {
    clearHideTimer();
    if (!hoveredOrFocused && !settingsOpen) {
      hideTimerRef.current = window.setTimeout(() => {
        setInactiveHidden(true);
      }, 3000);
    }
  }, [hoveredOrFocused, settingsOpen]);

  const revealToolbar = useCallback(() => {
    setInactiveHidden(false);
    scheduleHideTimer();
  }, [scheduleHideTimer]);

  useEffect(() => {
    if (!active) {
      clearHideTimer();
      return;
    }
    const target = containerRef.current ?? document;
    const onActivity = () => revealToolbar();
    scheduleHideTimer();
    target.addEventListener('mousemove', onActivity, { passive: true });
    target.addEventListener('pointerdown', onActivity, { passive: true });
    return () => {
      clearHideTimer();
      target.removeEventListener('mousemove', onActivity);
      target.removeEventListener('pointerdown', onActivity);
    };
  }, [active, containerRef, revealToolbar, scheduleHideTimer]);

  useEffect(() => {
    if (!active) return;
    if (hoveredOrFocused || settingsOpen) {
      clearHideTimer();
    } else {
      scheduleHideTimer();
    }
  }, [active, hoveredOrFocused, settingsOpen, scheduleHideTimer]);

  if (!active) return null;

  const isShown = !inactiveHidden || hoveredOrFocused || settingsOpen;

  const pttLabel = !micEnabled
    ? 'Microphone disabled'
    : pttHeld
      ? 'Speaking (S)'
      : 'Hold S to speak';

  return (
    <div
      data-testid="fullscreen-comms-toolbar"
      role="toolbar"
      aria-label="Fullscreen communication controls"
      onMouseEnter={() => {
        setHoveredOrFocused(true);
        setInactiveHidden(false);
      }}
      onMouseLeave={() => setHoveredOrFocused(false)}
      onFocus={() => {
        setHoveredOrFocused(true);
        setInactiveHidden(false);
      }}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
          setHoveredOrFocused(false);
        }
      }}
      className={`absolute left-1/2 top-4 z-40 flex -translate-x-1/2 items-center gap-2 rounded-2xl border border-white/12 bg-[#0c0c14]/88 px-3 py-1.5 text-xs shadow-2xl backdrop-blur-md transition-opacity duration-200 ${
        isShown
          ? 'opacity-100'
          : 'pointer-events-none opacity-0'
      }`}
    >
      <button
        type="button"
        onClick={() => void roomController.toggleMicrophone()}
        aria-label={micEnabled ? 'Disable microphone' : 'Enable microphone'}
        aria-pressed={micEnabled}
        data-testid="fullscreen-mic-toggle"
        className={`inline-flex items-center gap-1.5 rounded-xl px-2.5 py-1.5 font-medium transition ${
          effectiveMic
            ? 'bg-emerald-500/20 text-emerald-200 ring-1 ring-emerald-400/50 hover:bg-emerald-500/30'
            : micEnabled && pushToTalkEnabled
              ? 'bg-amber-500/15 text-amber-200 hover:bg-amber-500/25'
              : 'bg-rose-500/18 text-rose-200 hover:bg-rose-500/30'
        }`}
      >
        {effectiveMic ? (
          <Mic className="h-3.5 w-3.5 text-emerald-300" aria-hidden="true" />
        ) : (
          <MicOff className="h-3.5 w-3.5" aria-hidden="true" />
        )}
        <span>
          {effectiveMic
            ? 'Mic Live'
            : micEnabled && pushToTalkEnabled
              ? 'PTT Armed'
              : 'Mic Muted'}
        </span>
      </button>

      <button
        type="button"
        onClick={() => void roomController.toggleCamera()}
        aria-label={cameraEnabled ? 'Turn camera off' : 'Turn camera on'}
        aria-pressed={cameraEnabled}
        data-testid="fullscreen-cam-toggle"
        className={`inline-flex items-center gap-1.5 rounded-xl px-2.5 py-1.5 font-medium transition ${
          cameraEnabled
            ? 'bg-violet-500/25 text-violet-100 hover:bg-violet-500/35'
            : 'bg-white/8 text-zinc-300 hover:bg-white/15'
        }`}
      >
        {cameraEnabled ? (
          <Video className="h-3.5 w-3.5 text-violet-300" aria-hidden="true" />
        ) : (
          <VideoOff className="h-3.5 w-3.5" aria-hidden="true" />
        )}
        <span>{cameraEnabled ? 'Cam On' : 'Cam Off'}</span>
      </button>

      {pushToTalkEnabled && (
        <span
          data-testid="fullscreen-ptt-status"
          className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium ${
            pttHeld && micEnabled
              ? 'bg-emerald-500/25 text-emerald-200'
              : 'bg-white/8 text-zinc-300'
          }`}
        >
          <Radio className="h-3 w-3" aria-hidden="true" />
          {pttLabel}
        </span>
      )}
    </div>
  );
};
