import React, { useEffect, useRef, useState } from 'react';
import {
  Captions,
  Film,
  Maximize,
  Minimize,
  Pause,
  Play,
  RefreshCw,
  Tv2,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { useSynchronizedPlayer } from '@/hooks/useSynchronizedPlayer';
import { playbackDiagnostics } from '@/lib/diagnostics/playbackDiagnostics';
import { loadSubtitleFile } from '@/lib/media/subtitles';
import { roomController } from '@/services/roomController';
import { useMediaStore } from '@/stores/useMediaStore';
import { usePlaybackStore } from '@/stores/usePlaybackStore';
import { useRoomStore } from '@/stores/useRoomStore';
import { useUiStore } from '@/stores/useUiStore';
import { LocalFilePanel } from './LocalFilePanel';
import { StreamControlsBar } from '@/components/streaming/StreamControlsBar';

interface MoviePlayerProps {
  videoRef: React.RefObject<HTMLVideoElement | null>;
  theatreRef: React.RefObject<HTMLDivElement | null>;
  isFullscreen: boolean;
  onToggleFullscreen: () => void;
}

function formatClock(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '0:00';
  const hrs = Math.floor(sec / 3600);
  const mins = Math.floor((sec % 3600) / 60);
  const secs = Math.floor(sec % 60);
  const pad = (n: number) => String(n).padStart(2, '0');
  return hrs > 0 ? `${hrs}:${pad(mins)}:${pad(secs)}` : `${mins}:${pad(secs)}`;
}

const PLAYBACK_RATES = [0.5, 0.75, 1, 1.25, 1.5, 2];

/**
 * Isolated timeline scrubber so frequent timeupdate ticks (4 Hz) only re-render
 * this slim bar rather than the video element or setup panels.
 */
const TimelineScrubber: React.FC<{
  canControlPlayback: boolean;
  onSeek: (sec: number) => void;
}> = React.memo(({ canControlPlayback, onSeek }) => {
  const localCurrentTime = usePlaybackStore((s) => s.localCurrentTime);
  const localDuration = usePlaybackStore((s) => s.localDuration);

  return (
    <div className="mb-2 flex items-center gap-3">
      <span className="w-12 text-right font-mono text-[11px] text-zinc-300">
        {formatClock(localCurrentTime)}
      </span>
      <input
        type="range"
        aria-label="Seek movie position"
        min={0}
        max={Math.max(localDuration, 1)}
        step={0.1}
        disabled={!canControlPlayback}
        value={Math.min(localCurrentTime, Math.max(localDuration, 1))}
        onChange={(e) => onSeek(Number(e.target.value))}
        className="ct-slider h-1.5 flex-1 rounded-full bg-white/20 disabled:cursor-not-allowed disabled:opacity-60"
      />
      <span className="w-12 font-mono text-[11px] text-zinc-400">
        {localDuration > 0 ? formatClock(localDuration) : '--:--'}
      </span>
    </div>
  );
});
TimelineScrubber.displayName = 'TimelineScrubber';

export const MoviePlayer: React.FC<MoviePlayerProps> = ({
  videoRef,
  theatreRef: _theatreRef,
  isFullscreen,
  onToggleFullscreen,
}) => {
  const subtitleInputRef = useRef<HTMLInputElement>(null);
  const idleTimerRef = useRef<number | null>(null);

  const [controlsVisible, setControlsVisible] = useState(true);
  const [isDraggingFile, setIsDraggingFile] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [domAudioTracks, setDomAudioTracks] = useState<
    Array<{ id: string; label: string; language: string; enabled: boolean }>
  >([]);

  // Narrow selectors to avoid unnecessary re-renders on unrelated room/chat/diagnostics updates
  const viewingMode = useRoomStore((s) => s.snapshot?.viewingMode ?? 'idle');
  const hostParticipantId = useRoomStore((s) => s.snapshot?.hostParticipantId ?? null);
  const sharedPlaybackControls = useRoomStore(
    (s) => s.snapshot?.permissions.sharedPlaybackControls ?? false,
  );
  const activeStream = useRoomStore((s) => s.snapshot?.activeStream ?? null);
  const participantId = useRoomStore((s) => s.participantId);

  const localObjectUrl = usePlaybackStore((s) => s.localObjectUrl);
  const nativeFileHandleId = usePlaybackStore((s) => s.nativeFileHandleId);
  const activeEngine = usePlaybackStore((s) => s.activeEngine);
  const activeDecoder = usePlaybackStore((s) => s.activeDecoder);
  const nativeAudioTracks = usePlaybackStore((s) => s.nativeAudioTracks);
  const nativeSubtitleTracks = usePlaybackStore((s) => s.nativeSubtitleTracks);
  const audioDelaySec = usePlaybackStore((s) => s.audioDelaySec);
  const subtitleDelaySec = usePlaybackStore((s) => s.subtitleDelaySec);
  const subtitleVisible = usePlaybackStore((s) => s.subtitleVisible);
  const localMetadata = usePlaybackStore((s) => s.localMetadata);
  const isLocallyPlaying = usePlaybackStore((s) => s.isLocallyPlaying);
  const isLocallyBuffering = usePlaybackStore((s) => s.isLocallyBuffering);
  const autoplayBlocked = usePlaybackStore((s) => s.autoplayBlocked);
  const syncStatus = usePlaybackStore((s) => s.syncStatus);
  const estimatedDriftMs = usePlaybackStore((s) => s.estimatedDriftMs);
  const subtitles = usePlaybackStore((s) => s.subtitles);
  const activeSubtitleId = usePlaybackStore((s) => s.activeSubtitleId);
  const guestPlaybackRequest = usePlaybackStore((s) => s.guestPlaybackRequest);
  const authoritativeRate = usePlaybackStore((s) => s.authoritativeState?.playbackRate ?? 1);
  const authoritativePlaying = usePlaybackStore((s) => s.authoritativeState?.isPlaying ?? false);
  const authoritativePos = usePlaybackStore((s) => s.authoritativeState?.position ?? 0);
  const nativePlaybackTest = usePlaybackStore((s) => s.nativePlaybackTest);

  const movieVolume = useUiStore((s) => s.movieVolume);
  const movieMuted = useUiStore((s) => s.movieMuted);
  const objectFit = useUiStore((s) => s.objectFit);
  const theatreMode = useUiStore((s) => s.theatreMode);
  const setMovieVolume = useUiStore((s) => s.setMovieVolume);
  const setMovieMuted = useUiStore((s) => s.setMovieMuted);
  const setObjectFit = useUiStore((s) => s.setObjectFit);
  const setTheatreMode = useUiStore((s) => s.setTheatreMode);

  useSynchronizedPlayer(videoRef);

  const isHost = hostParticipantId === participantId;
  const isStreamReceiver =
    (viewingMode === 'local_stream' || viewingMode === 'screen_share') &&
    activeStream !== null &&
    activeStream.sharerParticipantId !== participantId;
  const isScreenShareSharer =
    viewingMode === 'screen_share' &&
    activeStream !== null &&
    activeStream.sharerParticipantId === participantId;

  const canControlPlayback =
    viewingMode === 'synchronized_local'
      ? isHost || sharedPlaybackControls
      : viewingMode === 'local_stream' && isHost;

  // Bind src or srcObject onto <video> cleanly based on viewing mode without redundant resets
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    if (viewingMode === 'synchronized_local') {
      if (video.srcObject !== null) {
        video.srcObject = null;
      }
      if (localObjectUrl) {
        if (video.getAttribute('src') !== localObjectUrl) {
          video.src = localObjectUrl;
          playbackDiagnostics.record({
            event: 'source_change',
            video,
            reason: 'Bound local movie blob URL',
          });
        }
      } else if (video.hasAttribute('src')) {
        video.removeAttribute('src');
        video.load();
        playbackDiagnostics.record({
          event: 'source_change',
          video,
          reason: 'Cleared local movie src',
        });
      }
      return;
    }

    if (isStreamReceiver) {
      if (video.hasAttribute('src')) {
        video.removeAttribute('src');
      }

      let currentStream: MediaStream | null = null;

      const tryPlayRemote = () => {
        if (!video.srcObject) return;
        void video
          .play()
          .then(() => {
            usePlaybackStore.getState().setAutoplayBlocked(false);
            useMediaStore.getState().setStreamStage('receiving');
          })
          .catch((err: unknown) => {
            if (err instanceof DOMException && err.name === 'NotAllowedError') {
              usePlaybackStore.getState().setAutoplayBlocked(true);
              useMediaStore.getState().setStreamStage('blocked');
            }
          });
      };

      const onAddTrack = (ev: MediaStreamTrackEvent) => {
        // Re-bind srcObject if a video track arrives after initial audio-only playback
        if (ev.track.kind === 'video' && currentStream) {
          video.srcObject = null;
          video.srcObject = currentStream;
          playbackDiagnostics.record({
            event: 'source_change',
            video,
            reason: 'Re-bound remote MediaStream after late video track arrival',
          });
        }
        tryPlayRemote();
      };

      const applyStream = (stream: MediaStream | null) => {
        if (currentStream && currentStream !== stream) {
          currentStream.removeEventListener('addtrack', onAddTrack);
        }
        currentStream = stream;

        if (video.srcObject !== stream) {
          video.srcObject = stream;
          playbackDiagnostics.record({
            event: 'source_change',
            video,
            reason: stream
              ? `Bound remote stream (videoTracks=${stream.getVideoTracks().length}, audioTracks=${stream.getAudioTracks().length})`
              : 'Cleared remote stream',
          });
        }

        if (stream) {
          stream.removeEventListener('addtrack', onAddTrack);
          stream.addEventListener('addtrack', onAddTrack);
          tryPlayRemote();
        }
      };

      const unsubscribe = roomController.subscribeRemoteMediaStream(applyStream);
      return () => {
        if (currentStream) {
          currentStream.removeEventListener('addtrack', onAddTrack);
        }
        unsubscribe();
      };
    }

    if (isScreenShareSharer) {
      if (video.hasAttribute('src')) {
        video.removeAttribute('src');
      }
      const outbound = roomController.getOutboundMediaStream();
      if (video.srcObject !== outbound) {
        video.srcObject = outbound;
        video.muted = true; // Never echo local screen capture audio back to sharer
        playbackDiagnostics.record({
          event: 'source_change',
          video,
          reason: 'Bound local screen-share preview stream',
        });
      }
      void video.play().catch(() => undefined);
    }
  }, [videoRef, viewingMode, localObjectUrl, isStreamReceiver, isScreenShareSharer]);

  // Inspect browser-exposed AudioTrackList (when supported by Edge/Chrome flags) without resetting video src
  useEffect(() => {
    const video = videoRef.current as
      | (HTMLVideoElement & {
          audioTracks?: {
            length: number;
            [index: number]: { id?: string; label?: string; language?: string; enabled: boolean };
            addEventListener?: (t: string, cb: () => void) => void;
            removeEventListener?: (t: string, cb: () => void) => void;
          };
        })
      | null;
    if (!video || !localObjectUrl || viewingMode !== 'synchronized_local') {
      setDomAudioTracks([]);
      return;
    }

    const syncTracks = () => {
      const list = video.audioTracks;
      if (!list || list.length === 0) {
        setDomAudioTracks([]);
        return;
      }
      const next: Array<{ id: string; label: string; language: string; enabled: boolean }> = [];
      for (let i = 0; i < list.length; i += 1) {
        const tr = list[i]!;
        next.push({
          id: tr.id || String(i),
          label: tr.label || `Track ${i + 1}`,
          language: tr.language || 'und',
          enabled: Boolean(tr.enabled),
        });
      }
      setDomAudioTracks(next);
    };

    syncTracks();
    video.addEventListener('loadedmetadata', syncTracks);
    video.audioTracks?.addEventListener?.('addtrack', syncTracks);
    video.audioTracks?.addEventListener?.('change', syncTracks);
    return () => {
      video.removeEventListener('loadedmetadata', syncTracks);
      video.audioTracks?.removeEventListener?.('addtrack', syncTracks);
      video.audioTracks?.removeEventListener?.('change', syncTracks);
    };
  }, [videoRef, localObjectUrl, viewingMode]);

  const handleSelectDomAudioTrack = (targetIdx: number) => {
    const video = videoRef.current as
      | (HTMLVideoElement & {
          audioTracks?: { length: number; [index: number]: { enabled: boolean } };
        })
      | null;
    if (!video?.audioTracks) return;
    for (let i = 0; i < video.audioTracks.length; i += 1) {
      video.audioTracks[i]!.enabled = i === targetIdx;
    }
    setDomAudioTracks((prev) =>
      prev.map((t, idx) => ({ ...t, enabled: idx === targetIdx })),
    );
  };

  // Auto-hide controls after inactivity while playing
  const pokeControls = () => {
    setControlsVisible(true);
    if (idleTimerRef.current !== null) {
      window.clearTimeout(idleTimerRef.current);
    }
    if (isLocallyPlaying) {
      idleTimerRef.current = window.setTimeout(() => {
        setControlsVisible(false);
      }, 3000);
    }
  };

  const showControls = !isLocallyPlaying || controlsVisible;

  useEffect(() => {
    if (!isLocallyPlaying && idleTimerRef.current !== null) {
      window.clearTimeout(idleTimerRef.current);
      idleTimerRef.current = null;
    }
    return () => {
      if (idleTimerRef.current !== null) {
        window.clearTimeout(idleTimerRef.current);
      }
    };
  }, [isLocallyPlaying]);

  useEffect(() => {
    if (!guestPlaybackRequest) return;
    const timer = window.setTimeout(() => {
      usePlaybackStore.getState().setGuestPlaybackRequest(null);
    }, 8000);
    return () => window.clearTimeout(timer);
  }, [guestPlaybackRequest]);

  const handlePlayPause = async () => {
    setActionError(null);
    const video = videoRef.current;

    if (nativePlaybackTest && video) {
      if (video.paused) {
        await video.play().catch(() => undefined);
      } else {
        video.pause();
      }
      return;
    }

    if (isStreamReceiver) {
      await roomController.requestGuestPlaybackChange(isLocallyPlaying ? 'pause' : 'play');
      return;
    }

    if (!canControlPlayback) return;

    if (viewingMode === 'local_stream' && video) {
      if (video.paused) {
        await video.play().catch(() => undefined);
      } else {
        video.pause();
      }
      return;
    }

    try {
      const currentPos =
        activeEngine === 'native_mpv'
          ? roomController.nativeMpvEngine.getCurrentTime()
          : (video?.currentTime ?? authoritativePos ?? 0);
      if (authoritativePlaying) {
        await roomController.sendPlaybackCommand({
          action: 'pause',
          position: currentPos,
        });
      } else {
        await roomController.sendPlaybackCommand({
          action: 'play',
          position: currentPos,
        });
      }
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to start playback.');
    }
  };

  const handleSeek = async (targetSec: number) => {
    setActionError(null);
    const video = videoRef.current;

    if (nativePlaybackTest && video) {
      video.currentTime = targetSec;
      return;
    }

    if (!canControlPlayback) return;

    if (viewingMode === 'local_stream' && video) {
      video.currentTime = targetSec;
      return;
    }

    try {
      await roomController.sendPlaybackCommand({
        action: 'seek',
        position: targetSec,
      });
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Seek failed.');
    }
  };

  const handleRateChange = async (rate: number) => {
    setActionError(null);
    const video = videoRef.current;

    if (nativePlaybackTest && video) {
      video.playbackRate = rate;
      return;
    }

    if (viewingMode === 'local_stream' && video) {
      video.playbackRate = rate;
      return;
    }

    if (!canControlPlayback) return;

    try {
      await roomController.sendPlaybackCommand({
        action: 'rate',
        playbackRate: rate,
      });
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Could not change speed.');
    }
  };

  const handleSubtitleUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const track = await loadSubtitleFile(file);
      usePlaybackStore.getState().addSubtitleTrack(track);
    } catch {
      setActionError('Failed to parse subtitle file. Supported formats: .vtt and .srt.');
    }
  };

  const handleEnableAutoplay = () => {
    const video = videoRef.current;
    if (!video) return;
    void video
      .play()
      .then(() => {
        usePlaybackStore.getState().setAutoplayBlocked(false);
        if (isStreamReceiver) {
          useMediaStore.getState().setStreamStage('receiving');
        }
      })
      .catch(() => undefined);
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDraggingFile(false);
    const file = e.dataTransfer.files?.[0];
    if (!file) return;
    if (viewingMode === 'synchronized_local') {
      void roomController.selectLocalMovieFile(file);
    } else if (viewingMode === 'local_stream' && isHost && videoRef.current) {
      void roomController.startLocalFileStream(
        videoRef.current,
        file,
        useUiStore.getState().preferredStreamQuality,
      );
    }
  };

  const hasVideoSource =
    (viewingMode === 'synchronized_local' &&
      (Boolean(localObjectUrl) ||
        (activeEngine === 'native_mpv' && Boolean(nativeFileHandleId)))) ||
    ((viewingMode === 'local_stream' || viewingMode === 'screen_share') &&
      Boolean(activeStream));

  const syncBadge = (() => {
    if (viewingMode !== 'synchronized_local') return null;
    if (nativePlaybackTest) {
      return {
        label: 'Native Test (Sync Off)',
        cls: 'bg-sky-500/15 text-sky-300 border-sky-500/35',
      };
    }
    switch (syncStatus) {
      case 'synchronized':
        return {
          label: 'Synchronized',
          cls: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
        };
      case 'correcting':
        return {
          label: `Correcting (${estimatedDriftMs ?? 0} ms)`,
          cls: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
        };
      case 'reconnecting':
        return { label: 'Reconnecting', cls: 'bg-rose-500/15 text-rose-300 border-rose-500/30' };
      case 'unavailable':
        return { label: 'Unavailable', cls: 'bg-rose-500/15 text-rose-300 border-rose-500/30' };
      default:
        return { label: 'Waiting', cls: 'bg-zinc-500/15 text-zinc-300 border-white/10' };
    }
  })();

  const activeSub = subtitles.find((s) => s.id === activeSubtitleId) ?? null;

  return (
    <div
      className="relative flex h-full w-full flex-col items-center justify-center overflow-hidden bg-black select-none"
      onMouseMove={pokeControls}
      onMouseLeave={() => isLocallyPlaying && setControlsVisible(false)}
      onDragOver={(e) => {
        e.preventDefault();
        setIsDraggingFile(true);
      }}
      onDragLeave={() => setIsDraggingFile(false)}
      onDrop={handleDrop}
    >
      <input
        ref={subtitleInputRef}
        type="file"
        accept=".vtt,.srt,text/vtt"
        onChange={handleSubtitleUpload}
        className="hidden"
      />

      {/* Primary Video Surface */}
      <video
        ref={videoRef}
        playsInline
        preload="auto"
        controls={nativePlaybackTest && viewingMode === 'synchronized_local'}
        onClick={() => {
          if (!nativePlaybackTest && hasVideoSource && canControlPlayback) {
            void handlePlayPause();
          }
        }}
        className={`h-full w-full ${
          objectFit === 'cover' ? 'object-cover' : 'object-contain'
        } ${hasVideoSource ? 'opacity-100' : 'opacity-0 pointer-events-none'}`}
      >
        {activeSub && (
          <track
            key={activeSub.id}
            kind="subtitles"
            src={activeSub.objectUrl}
            srcLang={activeSub.language}
            label={activeSub.label}
            default
          />
        )}
      </video>

      {/* Native mpv Active Theatre Status Banner when mpv renders via native window + overlay */}
      {viewingMode === 'synchronized_local' &&
        activeEngine === 'native_mpv' &&
        nativeFileHandleId && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center p-6">
            <div className="max-w-md rounded-2xl border border-violet-500/30 bg-[#11111a]/90 p-5 text-center backdrop-blur-xl">
              <Film className="mx-auto h-8 w-8 text-violet-400" aria-hidden="true" />
              <p className="mt-2 text-sm font-semibold text-zinc-100">
                Native mpv Playback Active
              </p>
              <p className="mt-1 text-xs text-zinc-400">
                {localMetadata?.fileName} · {activeDecoder || 'Hardware / Native Decoder'}
              </p>
              <p className="mt-2 text-[11px] text-zinc-400">
                Movie video renders natively in the CineTogether Native Player window with floating
                webcam overlay.
              </p>
            </div>
          </div>
        )}

      {/* Setup / Empty Stage Overlay */}
      {!hasVideoSource && (
        <div className="absolute inset-0 z-10 flex items-center justify-center p-4">
          {viewingMode === 'synchronized_local' ? (
            <LocalFilePanel
              onStartMovie={() => void handlePlayPause()}
              actionError={actionError}
            />
          ) : viewingMode === 'local_stream' || viewingMode === 'screen_share' ? (
            <StreamControlsBar videoRef={videoRef} />
          ) : (
            <div className="max-w-md rounded-2xl border border-white/10 bg-[#11111a]/90 p-6 text-center backdrop-blur-xl">
              <Film className="mx-auto h-8 w-8 text-violet-400" aria-hidden="true" />
              <h2 className="mt-3 text-base font-semibold text-zinc-100">Theatre Idle</h2>
              <p className="mt-1 text-xs text-zinc-400">
                Choose a viewing mode from the bottom toolbar to begin watching together.
              </p>
            </div>
          )}
        </div>
      )}

      {/* Streaming mode top compact bar when active stream is running */}
      {hasVideoSource && (viewingMode === 'local_stream' || viewingMode === 'screen_share') && (
        <div
          className={`absolute left-4 right-4 top-3 z-20 transition-opacity duration-200 ${
            showControls ? 'opacity-100' : 'pointer-events-none opacity-0'
          }`}
        >
          <StreamControlsBar videoRef={videoRef} />
        </div>
      )}

      {/* Compact floating file info / mismatch badge when video is loaded & paused (hidden in Native Test so raw controls remain unobstructed) */}
      {hasVideoSource &&
        viewingMode === 'synchronized_local' &&
        !isLocallyPlaying &&
        !nativePlaybackTest && (
        <div className="absolute left-4 right-4 top-3 z-20">
          <LocalFilePanel
            onStartMovie={() => void handlePlayPause()}
            actionError={actionError}
          />
        </div>
      )}

      {/* Drag and drop indicator */}
      {isDraggingFile && (
        <div className="pointer-events-none absolute inset-4 z-40 flex items-center justify-center rounded-2xl border-2 border-dashed border-violet-400 bg-violet-950/60 backdrop-blur-sm">
          <p className="text-base font-semibold text-violet-100">
            Drop movie file to open locally
          </p>
        </div>
      )}

      {/* Native Playback Test banner when enabled */}
      {hasVideoSource && nativePlaybackTest && viewingMode === 'synchronized_local' && (
        <div className="absolute left-4 top-4 z-30 flex items-center gap-2 rounded-full border border-sky-500/40 bg-sky-950/90 px-3 py-1 text-[11px] font-medium text-sky-200 backdrop-blur-md">
          <span>Native Test (Sync Off) — Using raw HTMLVideoElement controls</span>
          <button
            type="button"
            onClick={() => {
              usePlaybackStore.getState().setNativePlaybackTest(false);
              roomController.resumeFileHashingIfPaused();
            }}
            className="rounded-full bg-sky-500/30 px-2 py-0.5 text-[10px] font-semibold text-white hover:bg-sky-500/50"
          >
            Exit Test
          </button>
        </div>
      )}

      {/* Buffering indicator */}
      {isLocallyBuffering && hasVideoSource && (
        <div className="pointer-events-none absolute z-20 rounded-full border border-white/15 bg-black/75 px-4 py-2 text-xs font-medium text-zinc-200 backdrop-blur-md">
          Buffering video...
        </div>
      )}

      {/* Browser autoplay blocked overlay */}
      {autoplayBlocked && (
        <div className="absolute inset-0 z-30 flex items-center justify-center bg-black/70 backdrop-blur-sm">
          <button
            type="button"
            onClick={handleEnableAutoplay}
            data-testid="enable-playback-button"
            className="inline-flex items-center gap-2 rounded-2xl bg-violet-600 px-6 py-3.5 text-sm font-semibold text-white shadow-xl transition hover:bg-violet-500"
          >
            <Play className="h-5 w-5 fill-current" aria-hidden="true" />
            {isStreamReceiver
              ? 'Enable Movie Audio / Playback'
              : 'Enable Playback (Click to Resume Audio & Video)'}
          </button>
        </div>
      )}

      {/* Guest control request toast for host in streaming mode */}
      {isHost && guestPlaybackRequest && (
        <div className="absolute left-4 top-4 z-30 flex items-center gap-3 rounded-xl border border-violet-500/35 bg-[#12121d]/95 px-3.5 py-2 text-xs text-zinc-100 shadow-xl backdrop-blur-md">
          <span>
            <strong>{guestPlaybackRequest.displayName}</strong> requested{' '}
            {guestPlaybackRequest.action}
          </span>
          <button
            type="button"
            onClick={() => {
              usePlaybackStore.getState().setGuestPlaybackRequest(null);
              void handlePlayPause();
            }}
            className="rounded-lg bg-violet-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-violet-500"
          >
            Apply
          </button>
        </div>
      )}

      {/* Bottom custom cinematic player controls (hidden if Native Playback Test uses browser native controls) */}
      {hasVideoSource && !(nativePlaybackTest && viewingMode === 'synchronized_local') && (
        <div
          className={`absolute inset-x-0 bottom-0 z-20 bg-gradient-to-t from-black/90 via-black/60 to-transparent px-4 pb-3 pt-10 transition-opacity duration-200 ${
            showControls ? 'opacity-100' : 'pointer-events-none opacity-0'
          }`}
        >
          {!isStreamReceiver && viewingMode !== 'screen_share' ? (
            <TimelineScrubber
              canControlPlayback={canControlPlayback || nativePlaybackTest}
              onSeek={(sec) => void handleSeek(sec)}
            />
          ) : (
            <div className="mb-2 flex items-center gap-2 text-[11px] text-zinc-300">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-rose-500/20 px-2.5 py-0.5 font-semibold text-rose-300">
                <span className="h-1.5 w-1.5 rounded-full bg-rose-400" />
                LIVE STREAM
              </span>
              <span className="text-zinc-400">
                Controlled by {activeStream?.sharerParticipantId === participantId ? 'you' : 'host'}
              </span>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void handlePlayPause()}
                disabled={!canControlPlayback && !isStreamReceiver}
                aria-label={
                  isStreamReceiver
                    ? 'Request host play or pause'
                    : isLocallyPlaying
                      ? 'Pause movie'
                      : 'Play movie'
                }
                title={
                  isStreamReceiver
                    ? 'Request play/pause from host'
                    : canControlPlayback
                      ? 'Play / Pause (Space)'
                      : 'Host controls playback'
                }
                className="inline-flex h-9 w-9 items-center justify-center rounded-xl bg-white/10 text-white transition hover:bg-violet-600 disabled:opacity-45"
              >
                {isLocallyPlaying ? (
                  <Pause className="h-4 w-4 fill-current" aria-hidden="true" />
                ) : (
                  <Play className="h-4 w-4 fill-current" aria-hidden="true" />
                )}
              </button>

              {/* Personal Volume */}
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setMovieMuted(!movieMuted)}
                  aria-label={movieMuted ? 'Unmute movie' : 'Mute movie'}
                  title="Mute / Unmute movie (M)"
                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-zinc-200 hover:bg-white/10"
                >
                  {movieMuted || movieVolume === 0 ? (
                    <VolumeX className="h-4 w-4 text-rose-300" aria-hidden="true" />
                  ) : (
                    <Volume2 className="h-4 w-4" aria-hidden="true" />
                  )}
                </button>
                <input
                  type="range"
                  aria-label="Personal movie volume"
                  min={0}
                  max={1}
                  step={0.02}
                  value={movieMuted ? 0 : movieVolume}
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    setMovieMuted(v === 0);
                    setMovieVolume(v);
                  }}
                  className="ct-slider w-20"
                />
              </div>

              {localMetadata && localMetadata.width > 0 && (
                <span className="hidden rounded-md border border-white/10 bg-black/50 px-2 py-0.5 text-[10px] font-medium text-zinc-300 sm:inline-block">
                  {localMetadata.height >= 2160
                    ? '4K UHD'
                    : localMetadata.height >= 1440
                      ? '1440p QHD'
                      : `${localMetadata.width}×${localMetadata.height}`}
                </span>
              )}

              {syncBadge && (
                <button
                  type="button"
                  onClick={() => void roomController.runClockSyncBurst(3)}
                  title="Click to resynchronize clock"
                  className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[10px] font-medium ${syncBadge.cls}`}
                >
                  <RefreshCw className="h-2.5 w-2.5" aria-hidden="true" />
                  {syncBadge.label}
                </button>
              )}
            </div>

            <div className="flex items-center gap-1.5">
              {viewingMode === 'synchronized_local' &&
                activeEngine === 'native_mpv' &&
                nativeAudioTracks.length > 0 && (
                  <select
                    aria-label="Native audio language track"
                    value={nativeAudioTracks.find((t) => t.selected)?.index ?? nativeAudioTracks[0]!.index}
                    onChange={(e) =>
                      void roomController.nativeMpvEngine.selectAudioTrack(Number(e.target.value))
                    }
                    className="rounded-lg border border-white/10 bg-black/60 px-2 py-1 text-[11px] text-zinc-200"
                  >
                    {nativeAudioTracks.map((tr) => (
                      <option key={tr.index} value={tr.index}>
                        Audio: {(tr.language ?? 'und').toUpperCase()} ({tr.codec}
                        {tr.channels ? ` ${tr.channels}ch` : ''})
                      </option>
                    ))}
                  </select>
                )}

              {viewingMode === 'synchronized_local' &&
                activeEngine === 'native_mpv' && (
                  <div className="flex items-center gap-1">
                    <select
                      aria-label="Native subtitle track"
                      value={
                        subtitleVisible
                          ? (nativeSubtitleTracks.find((s) => s.selected)?.index ?? 'off')
                          : 'off'
                      }
                      onChange={(e) => {
                        if (e.target.value === 'off') {
                          void roomController.nativeMpvEngine.selectSubtitleTrack(null);
                        } else {
                          void roomController.nativeMpvEngine.selectSubtitleTrack(
                            Number(e.target.value),
                          );
                        }
                      }}
                      className="rounded-lg border border-white/10 bg-black/60 px-2 py-1 text-[11px] text-zinc-200"
                    >
                      <option value="off">Sub: Off</option>
                      {nativeSubtitleTracks.map((s) => (
                        <option key={s.index} value={s.index}>
                          Sub: {(s.language ?? 'und').toUpperCase()} ({s.codec})
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={() => void roomController.addNativeSubtitleFile()}
                      title="Load external .srt/.vtt/.ass subtitle"
                      className="rounded-lg border border-white/10 bg-black/60 px-2 py-1 text-[11px] text-zinc-200 hover:bg-white/10"
                    >
                      +Sub
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const next = Number((subtitleDelaySec - 0.5).toFixed(1));
                        usePlaybackStore.getState().setNativeDelays({ subtitleDelaySec: next });
                        void roomController.nativeMpvEngine.setSubtitleDelay(next);
                      }}
                      title={`Subtitle delay (${subtitleDelaySec}s)`}
                      className="rounded-lg bg-white/8 px-1.5 py-1 text-[10px] text-zinc-300 hover:bg-white/15"
                    >
                      Sub-0.5s
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const next = Number((audioDelaySec + 0.1).toFixed(1));
                        usePlaybackStore.getState().setNativeDelays({ audioDelaySec: next });
                        void roomController.nativeMpvEngine.setAudioDelay(next);
                      }}
                      title={`Audio delay (${audioDelaySec}s)`}
                      className="hidden rounded-lg bg-white/8 px-1.5 py-1 text-[10px] text-zinc-300 hover:bg-white/15 xl:inline-block"
                    >
                      Aud+0.1s
                    </button>
                  </div>
                )}

              {viewingMode === 'synchronized_local' && domAudioTracks.length > 1 && (
                <select
                  aria-label="Audio language track"
                  value={Math.max(
                    0,
                    domAudioTracks.findIndex((t) => t.enabled),
                  )}
                  onChange={(e) => handleSelectDomAudioTrack(Number(e.target.value))}
                  className="rounded-lg border border-white/10 bg-black/60 px-2 py-1 text-[11px] text-zinc-200"
                >
                  {domAudioTracks.map((tr, idx) => (
                    <option key={tr.id} value={idx}>
                      Audio: {tr.language.toUpperCase()} ({tr.label})
                    </option>
                  ))}
                </select>
              )}

              {viewingMode === 'synchronized_local' && canControlPlayback && (
                <select
                  aria-label="Playback speed"
                  value={authoritativeRate}
                  onChange={(e) => void handleRateChange(Number(e.target.value))}
                  className="rounded-lg border border-white/10 bg-black/60 px-2 py-1 text-[11px] text-zinc-200"
                >
                  {PLAYBACK_RATES.map((r) => (
                    <option key={r} value={r}>
                      {r}x
                    </option>
                  ))}
                </select>
              )}

              {/* Subtitles (Web / Browser engine) */}
              {viewingMode === 'synchronized_local' && activeEngine !== 'native_mpv' && (
                <button
                  type="button"
                  onClick={() => {
                    if (subtitles.length > 0 && activeSubtitleId) {
                      usePlaybackStore.getState().setActiveSubtitleId(null);
                    } else if (subtitles.length > 0) {
                      usePlaybackStore
                        .getState()
                        .setActiveSubtitleId(subtitles[0]!.id);
                    } else {
                      subtitleInputRef.current?.click();
                    }
                  }}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    subtitleInputRef.current?.click();
                  }}
                  aria-label="Subtitles (.vtt or .srt)"
                  title={
                    subtitles.length > 0
                      ? 'Toggle subtitles (right-click to load another .vtt/.srt)'
                      : 'Load local subtitles (.vtt or .srt)'
                  }
                  className={`inline-flex h-8 items-center gap-1 rounded-lg px-2 text-xs transition ${
                    activeSubtitleId
                      ? 'bg-violet-600/80 text-white'
                      : 'text-zinc-300 hover:bg-white/10'
                  }`}
                >
                  <Captions className="h-4 w-4" aria-hidden="true" />
                  <span className="hidden text-[11px] sm:inline">CC</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => setObjectFit(objectFit === 'contain' ? 'cover' : 'contain')}
                aria-label="Toggle video fit or fill"
                title={`Aspect: ${objectFit === 'contain' ? 'Fit (Original)' : 'Fill (Crop)'}`}
                className="rounded-lg px-2 py-1 text-[11px] text-zinc-300 hover:bg-white/10"
              >
                {objectFit === 'contain' ? 'Fit' : 'Fill'}
              </button>

              <button
                type="button"
                onClick={() => setTheatreMode(!theatreMode)}
                aria-label="Toggle theatre mode"
                title="Theatre Mode"
                className={`inline-flex h-8 w-8 items-center justify-center rounded-lg transition ${
                  theatreMode ? 'bg-violet-600/80 text-white' : 'text-zinc-300 hover:bg-white/10'
                }`}
              >
                <Tv2 className="h-4 w-4" aria-hidden="true" />
              </button>

              <button
                type="button"
                onClick={onToggleFullscreen}
                aria-label={isFullscreen ? 'Exit fullscreen' : 'Enter fullscreen'}
                title="Fullscreen (F)"
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-zinc-200 hover:bg-white/10"
              >
                {isFullscreen ? (
                  <Minimize className="h-4 w-4" aria-hidden="true" />
                ) : (
                  <Maximize className="h-4 w-4" aria-hidden="true" />
                )}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
