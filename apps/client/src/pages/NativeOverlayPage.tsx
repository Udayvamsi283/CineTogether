import React, { useEffect, useState } from 'react';
import { Mic, MicOff, Pause, Play, Radio, RotateCcw, RotateCw, Video, VideoOff, VolumeX } from 'lucide-react';
import {
  getDesktopBridge,
  type OverlayBubbleRenderPayload,
} from '@/lib/desktop/desktopBridge';

function formatClock(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '0:00';
  const hrs = Math.floor(sec / 3600);
  const mins = Math.floor((sec % 3600) / 60);
  const secs = Math.floor(sec % 60);
  const pad = (n: number) => String(n).padStart(2, '0');
  return hrs > 0 ? `${hrs}:${pad(mins)}:${pad(secs)}` : `${mins}:${pad(secs)}`;
}

/**
 * Transparent overlay window route (/#/native-overlay) rendered above managed native mpv playback.
 * Empty background stays click-through; hovering interactive controls toggles mouse capture safely.
 */
export const NativeOverlayPage: React.FC = () => {
  const [state, setState] = useState<OverlayBubbleRenderPayload | null>(null);
  const [controlsVisible, setControlsVisible] = useState(true);

  useEffect(() => {
    document.documentElement.style.background = 'transparent';
    document.body.style.background = 'transparent';

    const bridge = getDesktopBridge();
    if (!bridge) return;

    const unsubState = bridge.onOverlayState((payload) => {
      setState(payload);
    });

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.altKey || e.metaKey || e.isComposing) return;
      const k = e.key.toLowerCase();
      if (k === 's') {
        if (!e.repeat) bridge.emitOverlayAction({ type: 'ptt_down' });
      } else if (k === 'h') {
        if (!e.repeat) bridge.emitOverlayAction({ type: 'toggle_bubbles' });
      } else if (e.code === 'Space') {
        e.preventDefault();
        if (!e.repeat) bridge.emitOverlayAction({ type: 'toggle_play_pause' });
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() === 's') {
        bridge.emitOverlayAction({ type: 'ptt_up' });
      }
    };

    const onMouseMove = () => setControlsVisible(true);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('mousemove', onMouseMove);
    const timer = window.setInterval(() => setControlsVisible(false), 3200);

    return () => {
      unsubState();
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('mousemove', onMouseMove);
      window.clearInterval(timer);
    };
  }, []);

  const bridge = getDesktopBridge();
  const setInteractive = (active: boolean) => {
    bridge?.setOverlayInteractive(active);
  };

  if (!state) return null;

  return (
    <div className="relative h-screen w-screen overflow-hidden bg-transparent select-none">
      {/* Top Floating Communication Toolbar */}
      {state.local && (
        <div
          onMouseEnter={() => setInteractive(true)}
          onMouseLeave={() => setInteractive(false)}
          className={`absolute left-1/2 top-4 flex -translate-x-1/2 items-center gap-2 rounded-2xl border border-white/15 bg-[#0c0c14]/90 px-3 py-1.5 text-xs shadow-2xl backdrop-blur-md transition-opacity duration-200 ${
            controlsVisible ? 'opacity-100' : 'pointer-events-none opacity-0'
          }`}
        >
          <button
            type="button"
            onClick={() => bridge?.emitOverlayAction({ type: 'toggle_mic' })}
            className={`inline-flex items-center gap-1.5 rounded-xl px-2.5 py-1.5 font-medium ${
              state.local.effectiveMicEnabled
                ? 'bg-emerald-500/20 text-emerald-200'
                : 'bg-rose-500/20 text-rose-200'
            }`}
          >
            {state.local.effectiveMicEnabled ? (
              <Mic className="h-3.5 w-3.5" />
            ) : (
              <MicOff className="h-3.5 w-3.5" />
            )}
            <span>{state.local.effectiveMicEnabled ? 'Mic Live' : 'Mic Muted'}</span>
          </button>

          <button
            type="button"
            onClick={() => bridge?.emitOverlayAction({ type: 'toggle_cam' })}
            className={`inline-flex items-center gap-1.5 rounded-xl px-2.5 py-1.5 font-medium ${
              state.local.cameraEnabled
                ? 'bg-violet-500/25 text-violet-100'
                : 'bg-white/10 text-zinc-300'
            }`}
          >
            {state.local.cameraEnabled ? (
              <Video className="h-3.5 w-3.5" />
            ) : (
              <VideoOff className="h-3.5 w-3.5" />
            )}
            <span>{state.local.cameraEnabled ? 'Cam On' : 'Cam Off'}</span>
          </button>

          {state.local.pushToTalkEnabled && (
            <span className="inline-flex items-center gap-1 rounded-full bg-white/10 px-2 py-0.5 text-[11px] text-zinc-200">
              <Radio className="h-3 w-3" />
              {!state.local.micEnabled
                ? 'Microphone disabled'
                : state.local.pushToTalkKeyHeld
                  ? 'Speaking'
                  : 'Hold S to speak'}
            </span>
          )}

          {state.playback?.loaded && state.playback.canControl && (
            <div className="ml-2 flex items-center gap-1 border-l border-white/15 pl-2">
              <button
                type="button"
                onClick={() => bridge?.emitOverlayAction({ type: 'seek_delta', deltaSec: -10 })}
                title="Seek -10s"
                className="rounded-lg p-1.5 text-zinc-200 hover:bg-white/10"
              >
                <RotateCcw className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => bridge?.emitOverlayAction({ type: 'toggle_play_pause' })}
                title="Play / Pause"
                className="rounded-lg bg-violet-600 p-1.5 text-white hover:bg-violet-500"
              >
                {state.playback.isPlaying ? (
                  <Pause className="h-3.5 w-3.5" />
                ) : (
                  <Play className="h-3.5 w-3.5" />
                )}
              </button>
              <button
                type="button"
                onClick={() => bridge?.emitOverlayAction({ type: 'seek_delta', deltaSec: 10 })}
                title="Seek +10s"
                className="rounded-lg p-1.5 text-zinc-200 hover:bg-white/10"
              >
                <RotateCw className="h-3.5 w-3.5" />
              </button>
              <span className="ml-1 font-mono text-[10px] text-zinc-300">
                {formatClock(state.playback.currentTimeSec)} /{' '}
                {formatClock(state.playback.durationSec)}
              </span>
            </div>
          )}
        </div>
      )}

      {/* Floating Circular Bubbles (respects H global visibility toggle) */}
      {!state.bubblesGloballyHidden && (
        <div
          onMouseEnter={() => setInteractive(true)}
          onMouseLeave={() => setInteractive(false)}
          className="absolute bottom-6 right-6 flex flex-col gap-4"
        >
          {state.remote && (
            <div className="relative flex flex-col items-center">
              <div
                className={`h-32 w-32 overflow-hidden rounded-full bg-[#161622] shadow-2xl ${
                  state.showSpeakingRing &&
                  state.remote.isSpeaking &&
                  state.remote.micEnabled &&
                  !state.remote.locallyMuted
                    ? 'ring-3 ring-violet-400'
                    : 'ring-2 ring-white/20'
                }`}
              >
                {state.remote.cameraEnabled && state.remote.frameDataUrl ? (
                  <img
                    src={state.remote.frameDataUrl}
                    alt={state.remote.displayName}
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <div className="flex h-full w-full items-center justify-center text-xl font-semibold text-zinc-200">
                    {state.remote.displayName.slice(0, 2).toUpperCase()}
                  </div>
                )}
              </div>
              <button
                type="button"
                onClick={() =>
                  bridge?.emitOverlayAction({
                    type: 'toggle_remote_mute',
                    participantId: state.remote?.id,
                  })
                }
                className="-mt-3 inline-flex items-center gap-1 rounded-full border border-white/15 bg-[#12121d]/95 px-2 py-0.5 text-[10px] text-zinc-100 shadow-lg"
              >
                {state.remote.locallyMuted ? (
                  <>
                    <VolumeX className="h-3 w-3 text-rose-300" />
                    <span>Muted</span>
                  </>
                ) : state.remote.micEnabled ? (
                  <Mic className="h-3 w-3 text-emerald-300" />
                ) : (
                  <MicOff className="h-3 w-3 text-amber-300" />
                )}
                <span>{state.remote.displayName}</span>
              </button>
            </div>
          )}

          {state.local && (
            <div className="relative flex flex-col items-center">
              <div
                className={`h-32 w-32 overflow-hidden rounded-full bg-[#161622] shadow-2xl ${
                  state.local.pushToTalkEnabled &&
                  state.local.pushToTalkKeyHeld &&
                  state.local.micEnabled
                    ? 'ring-3 ring-emerald-400'
                    : state.showSpeakingRing &&
                        state.local.isSpeaking &&
                        state.local.effectiveMicEnabled
                      ? 'ring-3 ring-violet-400'
                      : 'ring-2 ring-white/20'
                }`}
              >
                {state.local.cameraEnabled && state.local.frameDataUrl ? (
                  <img
                    src={state.local.frameDataUrl}
                    alt={state.local.displayName}
                    className={`h-full w-full object-cover ${
                      state.local.mirror ? '-scale-x-100' : ''
                    }`}
                  />
                ) : (
                  <div className="flex h-full w-full items-center justify-center text-xl font-semibold text-zinc-200">
                    {state.local.displayName.slice(0, 2).toUpperCase()}
                  </div>
                )}
              </div>
              <button
                type="button"
                onClick={() => bridge?.emitOverlayAction({ type: 'toggle_mic' })}
                className="-mt-3 inline-flex items-center gap-1 rounded-full border border-white/15 bg-[#12121d]/95 px-2 py-0.5 text-[10px] text-zinc-100 shadow-lg"
              >
                {state.local.effectiveMicEnabled ? (
                  <Mic className="h-3 w-3 text-emerald-300" />
                ) : (
                  <MicOff className="h-3 w-3 text-rose-300" />
                )}
                <span>You</span>
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
