import React, { useEffect, useRef } from 'react';
import { EyeOff, Maximize2, Mic, MicOff, Minimize2, VolumeX, WifiOff } from 'lucide-react';
import { Rnd } from 'react-rnd';
import {
  BUBBLE_CONSTRAINTS,
  getBubblePixelCoords,
  getMaxBubbleSize,
  pixelCoordsToBubblePosition,
  scaleBubbleAroundCenter,
  type BubblePosition,
  type ContainerBounds,
} from '@/lib/playback/bubbleConstraints';

interface WebcamBubbleProps {
  id: string;
  displayName: string;
  isLocal: boolean;
  cameraEnabled: boolean;
  micEnabled: boolean;
  effectiveMicEnabled?: boolean;
  pushToTalkEnabled?: boolean;
  pushToTalkKeyHeld?: boolean;
  isSpeaking: boolean;
  showSpeakingRing: boolean;
  connected: boolean;
  mirror: boolean;
  stream: MediaStream | null;
  position: BubblePosition;
  containerBounds: ContainerBounds;
  minimized: boolean;
  voiceVolume: number;
  participantMuted: boolean;
  onPositionChange: (pos: BubblePosition) => void;
  onHide: () => void;
  onToggleMinimize: () => void;
  onToggleLocalMic?: () => void;
  onToggleRemoteMute?: () => void;
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/);
  if (parts.length === 0 || !parts[0]) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0] ?? ''}${parts[1]?.[0] ?? ''}`.toUpperCase();
}

export const WebcamBubble: React.FC<WebcamBubbleProps> = ({
  id: _id,
  displayName,
  isLocal,
  cameraEnabled,
  micEnabled,
  effectiveMicEnabled = micEnabled,
  pushToTalkEnabled = false,
  pushToTalkKeyHeld = false,
  isSpeaking,
  showSpeakingRing,
  connected,
  mirror,
  stream,
  position,
  containerBounds,
  minimized,
  voiceVolume,
  participantMuted,
  onPositionChange,
  onHide,
  onToggleMinimize,
  onToggleLocalMic,
  onToggleRemoteMute,
}) => {
  const videoRef = useRef<HTMLVideoElement>(null);
  const audioRef = useRef<HTMLAudioElement>(null);
  const bubbleWrapperRef = useRef<HTMLDivElement>(null);

  const latestPropsRef = useRef({
    position,
    containerBounds,
    minimized,
    onPositionChange,
  });

  useEffect(() => {
    latestPropsRef.current = { position, containerBounds, minimized, onPositionChange };
  });

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    if (!stream || !cameraEnabled) {
      video.srcObject = null;
      return;
    }

    const syncVideoElement = () => {
      if (video.srcObject !== stream) {
        video.srcObject = stream;
      }
      void video.play().catch(() => undefined);
    };

    const handleTrackChange = (ev: MediaStreamTrackEvent) => {
      if (ev.track.kind === 'video') {
        video.srcObject = null;
        video.srcObject = stream;
        void video.play().catch(() => undefined);
      }
    };

    syncVideoElement();
    stream.addEventListener('addtrack', handleTrackChange);
    stream.addEventListener('removetrack', handleTrackChange);
    return () => {
      stream.removeEventListener('addtrack', handleTrackChange);
      stream.removeEventListener('removetrack', handleTrackChange);
    };
  }, [stream, cameraEnabled]);

  // Remote voice audio plays via independent <audio> element (never muted on local preview)
  useEffect(() => {
    const audio = audioRef.current;
    if (isLocal || !audio) return;
    if (!stream) {
      audio.srcObject = null;
      return;
    }

    const syncAudioElement = () => {
      if (audio.srcObject !== stream) {
        audio.srcObject = stream;
      }
      audio.volume = participantMuted ? 0 : Math.max(0, Math.min(1, voiceVolume));
      audio.muted = participantMuted;
      void audio.play().catch(() => undefined);
    };

    const handleTrackChange = (ev: MediaStreamTrackEvent) => {
      if (ev.track.kind === 'audio') {
        audio.srcObject = null;
        audio.srcObject = stream;
        syncAudioElement();
      }
    };

    syncAudioElement();
    stream.addEventListener('addtrack', handleTrackChange);
    return () => {
      stream.removeEventListener('addtrack', handleTrackChange);
    };
  }, [isLocal, stream, voiceVolume, participantMuted]);

  // Ctrl + Scroll resizing strictly scoped to this hovered bubble (prevents page zoom cleanly)
  useEffect(() => {
    const el = bubbleWrapperRef.current;
    if (!el) return;

    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      e.stopPropagation();

      const { position: pos, containerBounds: bounds, minimized: isMin, onPositionChange: update } =
        latestPropsRef.current;
      if (isMin) return;

      const cur = getBubblePixelCoords(pos, bounds);
      // Normalize wheel delta cleanly across discrete mouse wheels and trackpads
      const normalizedSign = e.deltaY < 0 ? 1 : e.deltaY > 0 ? -1 : 0;
      if (normalizedSign === 0) return;

      const scaleFactor = normalizedSign > 0 ? 1.08 : 1 / 1.08;
      const requestedSize =
        normalizedSign > 0
          ? Math.max(cur.size + 6, Math.round(cur.size * scaleFactor))
          : Math.min(cur.size - 6, Math.round(cur.size * scaleFactor));

      update(scaleBubbleAroundCenter(pos, requestedSize, bounds));
    };

    el.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      el.removeEventListener('wheel', onWheel);
    };
  }, []);

  const dynamicMax = getMaxBubbleSize(containerBounds);
  const effectiveSize = minimized
    ? BUBBLE_CONSTRAINTS.MIN_SIZE
    : position.size;
  const coords = getBubblePixelCoords(
    { ...position, size: effectiveSize },
    containerBounds,
  );

  const localPttActive = isLocal && pushToTalkEnabled && pushToTalkKeyHeld && micEnabled;
  const isAudioLive = isLocal ? effectiveMicEnabled : micEnabled && !participantMuted;
  const hasRemoteAudioTrack = isLocal || Boolean(stream && stream.getAudioTracks().length > 0);

  const ringClass = localPttActive
    ? 'ring-3 ring-emerald-400 shadow-[0_0_24px_rgba(52,211,153,0.65)]'
    : showSpeakingRing && isSpeaking && isAudioLive
      ? 'ring-3 ring-violet-400 shadow-[0_0_22px_rgba(167,139,250,0.6)]'
      : 'ring-2 ring-white/15 shadow-xl';

  const micControlTooltip = isLocal
    ? micEnabled
      ? pushToTalkEnabled
        ? pushToTalkKeyHeld
          ? 'Push-to-Talk active (release S to mute)'
          : 'Push-to-Talk armed (hold S to speak, click to disable)'
        : 'Mute your mic (bubble)'
      : 'Unmute your mic (bubble)'
    : !hasRemoteAudioTrack
      ? `${displayName} microphone track unavailable`
      : participantMuted
        ? `Unmute ${displayName} locally`
        : !micEnabled
          ? `${displayName} muted their mic (click to mute locally)`
          : `Mute ${displayName} locally`;

  return (
    <>
      {!isLocal && <audio ref={audioRef} autoPlay playsInline />}
      <Rnd
        data-testid={`webcam-bubble-${isLocal ? 'self' : 'remote'}`}
        size={{ width: coords.size, height: coords.size }}
        position={{ x: coords.x, y: coords.y }}
        bounds="parent"
        lockAspectRatio={1}
        minWidth={BUBBLE_CONSTRAINTS.MIN_SIZE}
        minHeight={BUBBLE_CONSTRAINTS.MIN_SIZE}
        maxWidth={dynamicMax}
        maxHeight={dynamicMax}
        enableResizing={
          minimized
            ? false
            : {
                top: false,
                right: false,
                bottom: false,
                left: false,
                topRight: true,
                bottomRight: true,
                bottomLeft: true,
                topLeft: true,
              }
        }
        onDragStop={(_e, d) => {
          onPositionChange(
            pixelCoordsToBubblePosition(d.x, d.y, position.size, containerBounds),
          );
        }}
        onResizeStop={(_e, _dir, ref, _delta, pos) => {
          const newSize = ref.offsetWidth;
          onPositionChange(
            pixelCoordsToBubblePosition(pos.x, pos.y, newSize, containerBounds),
          );
        }}
        className="group pointer-events-auto z-30"
      >
        <div
          ref={bubbleWrapperRef}
          className="relative h-full w-full"
          title="Drag to move · Drag corners or Ctrl+Scroll to resize"
        >
          <div
            className={`relative h-full w-full cursor-grab overflow-hidden rounded-full bg-[#161622] transition-shadow active:cursor-grabbing ${ringClass}`}
            aria-label={`${displayName} webcam bubble`}
          >
            {cameraEnabled && stream ? (
              <video
                ref={videoRef}
                autoPlay
                playsInline
                muted
                className={`h-full w-full object-cover ${
                  isLocal && mirror ? '-scale-x-100' : ''
                }`}
              />
            ) : (
              <div className="flex h-full w-full flex-col items-center justify-center bg-gradient-to-br from-violet-950/70 to-zinc-900 text-zinc-200 select-none">
                <span
                  className={`font-semibold tracking-wide ${
                    coords.size < 95 ? 'text-base' : coords.size > 260 ? 'text-4xl' : 'text-xl'
                  }`}
                >
                  {getInitials(displayName)}
                </span>
              </div>
            )}

            {/* Status badges inside circular frame */}
            <div className="pointer-events-none absolute inset-x-0 bottom-2.5 flex items-center justify-center gap-1 px-2">
              <span className="max-w-[78%] truncate rounded-full bg-black/65 px-2 py-0.5 text-[10px] font-medium text-zinc-100 backdrop-blur-sm">
                {isLocal ? `${displayName} (You)` : displayName}
              </span>
              {!connected && (
                <span
                  className="inline-flex h-4 w-4 items-center justify-center rounded-full bg-amber-600/90 text-white"
                  title="Reconnecting"
                >
                  <WifiOff className="h-2.5 w-2.5" aria-hidden="true" />
                </span>
              )}
            </div>

            {/* Hover actions (top-right) */}
            <div className="absolute right-1.5 top-1.5 flex gap-1 opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100">
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onToggleMinimize();
                }}
                aria-label={
                  minimized ? `Expand ${displayName} bubble` : `Minimize ${displayName} bubble`
                }
                title={minimized ? 'Expand bubble' : 'Minimize bubble'}
                className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-black/70 text-zinc-200 hover:bg-violet-600 hover:text-white"
              >
                {minimized ? (
                  <Maximize2 className="h-3 w-3" aria-hidden="true" />
                ) : (
                  <Minimize2 className="h-3 w-3" aria-hidden="true" />
                )}
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onHide();
                }}
                aria-label={`Hide ${displayName} bubble`}
                title="Hide bubble"
                className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-black/70 text-zinc-200 hover:bg-rose-600 hover:text-white"
              >
                <EyeOff className="h-3 w-3" aria-hidden="true" />
              </button>
            </div>
          </div>

          {/* Individual microphone control pill centered below the circular bubble */}
          <div className="absolute -bottom-3 left-1/2 z-10 -translate-x-1/2">
            <button
              type="button"
              data-testid={`bubble-mic-${isLocal ? 'self' : 'remote'}`}
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                if (isLocal) onToggleLocalMic?.();
                else onToggleRemoteMute?.();
              }}
              aria-label={micControlTooltip}
              title={micControlTooltip}
              className={`inline-flex h-6 items-center gap-1 rounded-full border px-2 text-[10px] font-medium shadow-lg backdrop-blur-md transition ${
                isLocal
                  ? localPttActive
                    ? 'border-emerald-400/60 bg-emerald-600 text-white'
                    : effectiveMicEnabled
                      ? 'border-white/15 bg-[#12121d]/90 text-emerald-300 hover:bg-white/15'
                      : 'border-rose-500/45 bg-rose-950/90 text-rose-200 hover:bg-rose-900'
                  : participantMuted
                    ? 'border-rose-500/50 bg-rose-950/95 text-rose-200 hover:bg-rose-900'
                    : !micEnabled
                      ? 'border-white/15 bg-[#12121d]/90 text-amber-300 hover:bg-white/15'
                      : 'border-white/15 bg-[#12121d]/90 text-emerald-300 hover:bg-white/15'
              }`}
            >
              {isLocal ? (
                effectiveMicEnabled ? (
                  <Mic className="h-3 w-3" aria-hidden="true" />
                ) : (
                  <MicOff className="h-3 w-3" aria-hidden="true" />
                )
              ) : participantMuted ? (
                <VolumeX className="h-3 w-3" aria-hidden="true" />
              ) : micEnabled ? (
                <Mic className="h-3 w-3" aria-hidden="true" />
              ) : (
                <MicOff className="h-3 w-3" aria-hidden="true" />
              )}
              {isLocal && pushToTalkEnabled && micEnabled && (
                <span>{pushToTalkKeyHeld ? 'Speaking' : 'Hold S'}</span>
              )}
              {!isLocal && participantMuted && <span>Muted</span>}
            </button>
          </div>
        </div>
      </Rnd>
    </>
  );
};
