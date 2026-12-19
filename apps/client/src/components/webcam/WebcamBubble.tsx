import React, { useEffect, useRef } from 'react';
import { EyeOff, MicOff, Minimize2, Maximize2, WifiOff } from 'lucide-react';
import { Rnd } from 'react-rnd';
import {
  BUBBLE_CONSTRAINTS,
  getBubblePixelCoords,
  pixelCoordsToBubblePosition,
  type BubblePosition,
  type ContainerBounds,
} from '@/lib/playback/bubbleConstraints';

interface WebcamBubbleProps {
  id: string;
  displayName: string;
  isLocal: boolean;
  cameraEnabled: boolean;
  micEnabled: boolean;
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
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/);
  if (parts.length === 0 || !parts[0]) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0] ?? ''}${parts[1]?.[0] ?? ''}`.toUpperCase();
}

export const WebcamBubble: React.FC<WebcamBubbleProps> = ({
  id,
  displayName,
  isLocal,
  cameraEnabled,
  micEnabled,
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
}) => {
  const videoRef = useRef<HTMLVideoElement>(null);
  const audioRef = useRef<HTMLAudioElement>(null);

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
        // Re-bind srcObject when a remote video track is added/removed on an existing MediaStream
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

  const effectiveSize = minimized
    ? BUBBLE_CONSTRAINTS.MIN_SIZE
    : position.size;
  const coords = getBubblePixelCoords(
    { ...position, size: effectiveSize },
    containerBounds,
  );

  const ringClass =
    showSpeakingRing && isSpeaking && micEnabled
      ? 'ring-3 ring-violet-400 shadow-[0_0_22px_rgba(167,139,250,0.6)]'
      : 'ring-2 ring-white/15 shadow-xl';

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
        maxWidth={BUBBLE_CONSTRAINTS.MAX_SIZE}
        maxHeight={BUBBLE_CONSTRAINTS.MAX_SIZE}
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
                  coords.size < 95 ? 'text-base' : 'text-xl'
                }`}
              >
                {getInitials(displayName)}
              </span>
            </div>
          )}

          {/* Status badges */}
          <div className="pointer-events-none absolute inset-x-0 bottom-1.5 flex items-center justify-center gap-1 px-2">
            <span className="max-w-[78%] truncate rounded-full bg-black/65 px-2 py-0.5 text-[10px] font-medium text-zinc-100 backdrop-blur-sm">
              {isLocal ? `${displayName} (You)` : displayName}
            </span>
            {!micEnabled && (
              <span
                className="inline-flex h-4 w-4 items-center justify-center rounded-full bg-rose-600/90 text-white"
                title="Microphone muted"
              >
                <MicOff className="h-2.5 w-2.5" aria-hidden="true" />
              </span>
            )}
            {!connected && (
              <span
                className="inline-flex h-4 w-4 items-center justify-center rounded-full bg-amber-600/90 text-white"
                title="Reconnecting"
              >
                <WifiOff className="h-2.5 w-2.5" aria-hidden="true" />
              </span>
            )}
          </div>

          {/* Hover actions */}
          <div className="absolute right-1.5 top-1.5 flex gap-1 opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onToggleMinimize();
              }}
              aria-label={minimized ? `Expand ${displayName} bubble` : `Minimize ${displayName} bubble`}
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
        <span className="sr-only" id={`bubble-${id}`}>
          Draggable and resizable webcam bubble
        </span>
      </Rnd>
    </>
  );
};
