import React, { useEffect, useState } from 'react';
import { Eye } from 'lucide-react';
import {
  defaultBubblePositionForSlot,
  type ContainerBounds,
} from '@/lib/playback/bubbleConstraints';
import { roomController } from '@/services/roomController';
import { useMediaStore } from '@/stores/useMediaStore';
import {
  selectLocalParticipant,
  selectRemoteParticipant,
  useRoomStore,
} from '@/stores/useRoomStore';
import { useUiStore } from '@/stores/useUiStore';
import { WebcamBubble } from './WebcamBubble';

interface WebcamBubbleLayerProps {
  containerRef: React.RefObject<HTMLDivElement | null>;
}

export const WebcamBubbleLayer: React.FC<WebcamBubbleLayerProps> = ({ containerRef }) => {
  const localParticipant = useRoomStore(selectLocalParticipant);
  const remoteParticipant = useRoomStore(selectRemoteParticipant);
  const cameraEnabled = useMediaStore((s) => s.cameraEnabled);
  const micEnabled = useMediaStore((s) => s.micEnabled);
  const effectiveMicEnabled = useMediaStore((s) => s.effectiveMicrophoneEnabled);
  const pushToTalkKeyHeld = useMediaStore((s) => s.pushToTalkKeyHeld);
  const localSpeaking = useMediaStore((s) => s.localSpeaking);

  const pushToTalkEnabled = useUiStore((s) => s.pushToTalkEnabled);
  const mirrorSelfPreview = useUiStore((s) => s.mirrorSelfPreview);
  const showSpeakingRing = useUiStore((s) => s.showSpeakingRing);
  const hideSelfBubble = useUiStore((s) => s.hideSelfBubble);
  const bubblesGloballyHidden = useUiStore((s) => s.bubblesGloballyHidden);
  const hiddenBubbleIds = useUiStore((s) => s.hiddenBubbleIds);
  const minimizedBubbleIds = useUiStore((s) => s.minimizedBubbleIds);
  const bubblePositions = useUiStore((s) => s.bubblePositions);
  const voiceVolume = useUiStore((s) => s.voiceVolume);
  const participantVolumes = useUiStore((s) => s.participantVolumes);
  const participantMuted = useUiStore((s) => s.participantMuted);

  const setBubblePosition = useUiStore((s) => s.setBubblePosition);
  const setBubbleHidden = useUiStore((s) => s.setBubbleHidden);
  const setBubbleMinimized = useUiStore((s) => s.setBubbleMinimized);
  const setHideSelfBubble = useUiStore((s) => s.setHideSelfBubble);
  const setParticipantMuted = useUiStore((s) => s.setParticipantMuted);

  const [bounds, setBounds] = useState<ContainerBounds>({ width: 960, height: 540 });
  const [remoteStream, setRemoteStream] = useState<MediaStream | null>(() =>
    roomController.getRemoteCommStream(),
  );

  useEffect(() => {
    return roomController.subscribeRemoteCommStream(setRemoteStream);
  }, []);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const update = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setBounds({ width: rect.width, height: rect.height });
      }
    };
    update();

    const observer = new ResizeObserver(update);
    observer.observe(el);
    window.addEventListener('resize', update);
    document.addEventListener('fullscreenchange', update);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', update);
      document.removeEventListener('fullscreenchange', update);
    };
  }, [containerRef]);

  const localHidden = hideSelfBubble || Boolean(hiddenBubbleIds.self);
  const remoteHidden = Boolean(remoteParticipant && hiddenBubbleIds[remoteParticipant.id]);

  // Note: When bubblesGloballyHidden (H shortcut) is active, visual bubbles are hidden ONLY;
  // remote audio remains live via HiddenRemoteAudio, camera/mic stay active, and individual state is preserved.
  const showVisualLocal = Boolean(localParticipant && !localHidden && !bubblesGloballyHidden);
  const showVisualRemote = Boolean(remoteParticipant && !remoteHidden && !bubblesGloballyHidden);

  return (
    <div
      data-testid="webcam-bubble-layer"
      data-bubbles-hidden={bubblesGloballyHidden ? 'true' : 'false'}
      className="pointer-events-none absolute inset-0 overflow-hidden"
    >
      {/* Restore individually hidden bubbles pill (only shown when visual layer is visible) */}
      {!bubblesGloballyHidden && (localHidden || remoteHidden) && (
        <div className="pointer-events-auto absolute right-4 top-14 z-30 flex items-center gap-2">
          {localHidden && localParticipant && (
            <button
              type="button"
              onClick={() => {
                setHideSelfBubble(false);
                setBubbleHidden('self', false);
              }}
              className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-black/70 px-3 py-1 text-xs text-zinc-200 backdrop-blur-md hover:bg-violet-600/80"
            >
              <Eye className="h-3.5 w-3.5" aria-hidden="true" />
              Show Self Bubble
            </button>
          )}
          {remoteHidden && remoteParticipant && (
            <button
              type="button"
              onClick={() => setBubbleHidden(remoteParticipant.id, false)}
              className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-black/70 px-3 py-1 text-xs text-zinc-200 backdrop-blur-md hover:bg-violet-600/80"
            >
              <Eye className="h-3.5 w-3.5" aria-hidden="true" />
              Show {remoteParticipant.displayName}
            </button>
          )}
        </div>
      )}

      {showVisualLocal && localParticipant && (
        <WebcamBubble
          id="self"
          displayName={localParticipant.displayName}
          isLocal
          cameraEnabled={cameraEnabled}
          micEnabled={micEnabled}
          effectiveMicEnabled={effectiveMicEnabled}
          pushToTalkEnabled={pushToTalkEnabled}
          pushToTalkKeyHeld={pushToTalkKeyHeld}
          isSpeaking={localSpeaking}
          showSpeakingRing={showSpeakingRing}
          connected={localParticipant.connected}
          mirror={mirrorSelfPreview}
          stream={roomController.localMedia.getStream()}
          position={bubblePositions.self ?? defaultBubblePositionForSlot(0)}
          containerBounds={bounds}
          minimized={Boolean(minimizedBubbleIds.self)}
          voiceVolume={1}
          participantMuted={false}
          onPositionChange={(pos) => setBubblePosition('self', pos)}
          onHide={() => setBubbleHidden('self', true)}
          onToggleMinimize={() =>
            setBubbleMinimized('self', !minimizedBubbleIds.self)
          }
          onToggleLocalMic={() => void roomController.toggleMicrophone()}
        />
      )}

      {showVisualRemote && remoteParticipant && (
        <WebcamBubble
          id={remoteParticipant.id}
          displayName={remoteParticipant.displayName}
          isLocal={false}
          cameraEnabled={remoteParticipant.mediaState.cameraEnabled}
          micEnabled={remoteParticipant.mediaState.micEnabled}
          isSpeaking={remoteParticipant.mediaState.isSpeaking}
          showSpeakingRing={showSpeakingRing}
          connected={remoteParticipant.connected}
          mirror={false}
          stream={remoteStream}
          position={bubblePositions.remote ?? defaultBubblePositionForSlot(1)}
          containerBounds={bounds}
          minimized={Boolean(minimizedBubbleIds[remoteParticipant.id])}
          voiceVolume={
            voiceVolume * (participantVolumes[remoteParticipant.id] ?? 1)
          }
          participantMuted={Boolean(participantMuted[remoteParticipant.id])}
          onPositionChange={(pos) => setBubblePosition('remote', pos)}
          onHide={() => setBubbleHidden(remoteParticipant.id, true)}
          onToggleMinimize={() =>
            setBubbleMinimized(
              remoteParticipant.id,
              !minimizedBubbleIds[remoteParticipant.id],
            )
          }
          onToggleRemoteMute={() =>
            setParticipantMuted(
              remoteParticipant.id,
              !participantMuted[remoteParticipant.id],
            )
          }
        />
      )}

      {/* Keep remote audio active whenever remote bubble is hidden individually OR globally via H */}
      {remoteParticipant && (remoteHidden || bubblesGloballyHidden) && (
        <HiddenRemoteAudio
          stream={remoteStream}
          volume={voiceVolume * (participantVolumes[remoteParticipant.id] ?? 1)}
          muted={Boolean(participantMuted[remoteParticipant.id])}
        />
      )}
    </div>
  );
};

const HiddenRemoteAudio: React.FC<{
  stream: MediaStream | null;
  volume: number;
  muted: boolean;
}> = ({ stream, volume, muted }) => {
  const ref = React.useRef<HTMLAudioElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (!stream) {
      el.srcObject = null;
      return;
    }

    const syncAudio = () => {
      if (el.srcObject !== stream) {
        el.srcObject = stream;
      }
      el.volume = muted ? 0 : Math.max(0, Math.min(1, volume));
      el.muted = muted;
      void el.play().catch(() => undefined);
    };

    const onAddTrack = (ev: MediaStreamTrackEvent) => {
      if (ev.track.kind === 'audio') {
        el.srcObject = null;
        el.srcObject = stream;
        syncAudio();
      }
    };

    syncAudio();
    stream.addEventListener('addtrack', onAddTrack);
    return () => {
      stream.removeEventListener('addtrack', onAddTrack);
    };
  }, [stream, volume, muted]);
  return <audio ref={ref} autoPlay playsInline className="hidden" />;
};
