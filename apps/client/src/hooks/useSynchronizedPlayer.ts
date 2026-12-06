import { useEffect, useRef } from 'react';
import { SYNC_DEFAULTS } from '@cinetogether/shared';
import {
  computeExpectedPlaybackPosition,
  evaluateDriftCorrection,
} from '@/lib/synchronization/driftEngine';
import { roomController } from '@/services/roomController';
import { useMediaStore } from '@/stores/useMediaStore';
import { usePlaybackStore } from '@/stores/usePlaybackStore';
import { useRoomStore } from '@/stores/useRoomStore';
import { useUiStore } from '@/stores/useUiStore';

export function useSynchronizedPlayer(
  videoRef: React.RefObject<HTMLVideoElement | null>,
) {
  const snapshot = useRoomStore((s) => s.snapshot);
  const connectionStatus = useRoomStore((s) => s.connectionStatus);
  const authoritativeState = usePlaybackStore((s) => s.authoritativeState);
  const scheduledAction = usePlaybackStore((s) => s.scheduledAction);
  const localObjectUrl = usePlaybackStore((s) => s.localObjectUrl);
  const movieVolume = useUiStore((s) => s.movieVolume);
  const movieMuted = useUiStore((s) => s.movieMuted);
  const audioDucking = useUiStore((s) => s.audioDucking);
  const remoteSpeaking = useMediaStore((s) => s.remoteSpeaking);

  const softCorrectingRef = useRef(false);
  const lastHardSeekPerfRef = useRef(0);
  const scheduledTimerRef = useRef<number | null>(null);
  const bufferingTimerRef = useRef<number | null>(null);
  const isBufferingReportedRef = useRef(false);
  const lastRevisionAppliedRef = useRef<number>(0);

  const viewingMode = snapshot?.viewingMode ?? 'idle';
  const localParticipantId = useRoomStore((s) => s.participantId);
  const isStreamReceiver =
    (viewingMode === 'local_stream' || viewingMode === 'screen_share') &&
    snapshot?.activeStream !== null &&
    snapshot?.activeStream.sharerParticipantId !== localParticipantId;

  // Apply personal movie volume + mute + optional audio ducking
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    const duckMultiplier = audioDucking && remoteSpeaking ? 0.28 : 1;
    useMediaStore.getState().setIsDuckingActive(audioDucking && remoteSpeaking);

    const effectiveVolume = Math.max(0, Math.min(1, movieVolume * duckMultiplier));

    if (viewingMode === 'local_stream' && !isStreamReceiver) {
      // Host in local_stream routes personal audio via Web Audio monitor GainNode
      if (roomController.hasBoundStreamAudioFor(video)) {
        roomController.updateStreamMonitorVolume(effectiveVolume, movieMuted);
      } else {
        video.volume = effectiveVolume;
        video.muted = movieMuted;
      }
      return;
    }

    video.volume = effectiveVolume;
    video.muted = movieMuted;
  }, [videoRef, movieVolume, movieMuted, audioDucking, remoteSpeaking, viewingMode, isStreamReceiver]);

  // Execute scheduled playback actions at exact estimated server time
  useEffect(() => {
    if (scheduledTimerRef.current !== null) {
      clearTimeout(scheduledTimerRef.current);
      scheduledTimerRef.current = null;
    }
    if (!scheduledAction || viewingMode !== 'synchronized_local') return;

    const video = videoRef.current;
    if (!video || !localObjectUrl) return;
    if (snapshot && scheduledAction.mediaGeneration !== snapshot.mediaGeneration) return;

    const nowPerf = performance.now();
    const targetPerf = roomController.clockSync.serverTimeToLocalPerfNow(
      scheduledAction.executeAtServerMs,
      nowPerf,
    );
    const delayMs = Math.max(0, targetPerf - nowPerf);

    // Pre-seek while waiting for the scheduled start timestamp
    if (Math.abs(video.currentTime - scheduledAction.targetPosition) > 0.08) {
      lastHardSeekPerfRef.current = performance.now();
      video.currentTime = scheduledAction.targetPosition;
    }
    video.playbackRate = scheduledAction.playbackRate;

    const executeStart = () => {
      scheduledTimerRef.current = null;
      const v = videoRef.current;
      if (!v) return;
      const serverNow = roomController.clockSync.estimateServerNow();
      const expected = computeExpectedPlaybackPosition(
        {
          mediaId: authoritativeState?.mediaId ?? 'movie',
          mediaGeneration: scheduledAction.mediaGeneration,
          isPlaying: true,
          position: scheduledAction.targetPosition,
          playbackRate: scheduledAction.playbackRate,
          updatedAt: scheduledAction.executeAtServerMs,
          revision: scheduledAction.revision,
        },
        serverNow,
        Number.isFinite(v.duration) ? v.duration : undefined,
      );
      if (Math.abs(v.currentTime - expected) > 0.15) {
        v.currentTime = expected;
      }
      v.playbackRate = scheduledAction.playbackRate;
      void v
        .play()
        .then(() => {
          usePlaybackStore.getState().setAutoplayBlocked(false);
        })
        .catch((err: unknown) => {
          if (err instanceof DOMException && err.name === 'NotAllowedError') {
            usePlaybackStore.getState().setAutoplayBlocked(true);
          }
        });
    };

    if (delayMs <= 16) {
      executeStart();
    } else {
      scheduledTimerRef.current = window.setTimeout(executeStart, delayMs);
    }

    return () => {
      if (scheduledTimerRef.current !== null) {
        clearTimeout(scheduledTimerRef.current);
        scheduledTimerRef.current = null;
      }
    };
  }, [scheduledAction, viewingMode, localObjectUrl, snapshot, authoritativeState?.mediaId, videoRef]);

  // Apply authoritative state transitions immediately (pause/seek/rate/rejoin mid-playback)
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !authoritativeState || viewingMode !== 'synchronized_local' || !localObjectUrl) {
      return;
    }
    if (snapshot && authoritativeState.mediaGeneration !== snapshot.mediaGeneration) return;

    const isNewRevision = authoritativeState.revision !== lastRevisionAppliedRef.current;
    lastRevisionAppliedRef.current = authoritativeState.revision;

    const serverNow = roomController.clockSync.estimateServerNow();
    const duration = Number.isFinite(video.duration) ? video.duration : undefined;

    if (!authoritativeState.isPlaying) {
      if (!video.paused) {
        video.pause();
      }
      const targetPos = computeExpectedPlaybackPosition(authoritativeState, serverNow, duration);
      if (Math.abs(video.currentTime - targetPos) > 0.15) {
        lastHardSeekPerfRef.current = performance.now();
        video.currentTime = targetPos;
      }
      video.playbackRate = authoritativeState.playbackRate;
      softCorrectingRef.current = false;
      usePlaybackStore.getState().setSyncMetrics({
        syncStatus: 'synchronized',
        estimatedDriftMs: 0,
      });
      return;
    }

    // If playing and this is NOT waiting on a future scheduled start timestamp
    if (serverNow >= authoritativeState.updatedAt) {
      const expected = computeExpectedPlaybackPosition(authoritativeState, serverNow, duration);
      if (isNewRevision && Math.abs(video.currentTime - expected) > 0.35) {
        lastHardSeekPerfRef.current = performance.now();
        video.currentTime = expected;
      }
      if (video.paused && !usePlaybackStore.getState().autoplayBlocked) {
        void video
          .play()
          .then(() => {
            usePlaybackStore.getState().setAutoplayBlocked(false);
          })
          .catch((err: unknown) => {
            if (err instanceof DOMException && err.name === 'NotAllowedError') {
              usePlaybackStore.getState().setAutoplayBlocked(true);
            }
          });
      }
    }
  }, [authoritativeState, viewingMode, localObjectUrl, snapshot, videoRef]);

  // Periodic drift correction loop + visibilitychange resync
  useEffect(() => {
    if (viewingMode !== 'synchronized_local' || !localObjectUrl) {
      return;
    }

    const runEvaluation = () => {
      const video = videoRef.current;
      const state = usePlaybackStore.getState().authoritativeState;
      const snap = useRoomStore.getState().snapshot;
      if (!video || !state || !snap || state.mediaGeneration !== snap.mediaGeneration) return;

      if (useRoomStore.getState().connectionStatus !== 'connected') {
        usePlaybackStore.getState().setSyncMetrics({
          syncStatus: 'reconnecting',
          estimatedDriftMs: usePlaybackStore.getState().estimatedDriftMs,
        });
        return;
      }

      const serverNow = roomController.clockSync.estimateServerNow();
      // Do not evaluate drift before a scheduled start timestamp arrives
      if (state.isPlaying && serverNow < state.updatedAt) {
        usePlaybackStore.getState().setSyncMetrics({
          syncStatus: 'waiting',
          estimatedDriftMs: 0,
        });
        return;
      }

      const duration = Number.isFinite(video.duration) ? video.duration : undefined;
      const expectedSec = computeExpectedPlaybackPosition(state, serverNow, duration);

      // Ensure video is playing if authoritative state is playing
      if (state.isPlaying && video.paused && !usePlaybackStore.getState().autoplayBlocked) {
        void video
          .play()
          .then(() => usePlaybackStore.getState().setAutoplayBlocked(false))
          .catch((err: unknown) => {
            if (err instanceof DOMException && err.name === 'NotAllowedError') {
              usePlaybackStore.getState().setAutoplayBlocked(true);
            }
          });
      }

      const nowPerf = performance.now();
      const decision = evaluateDriftCorrection({
        currentTimeSec: video.currentTime,
        expectedTimeSec: expectedSec,
        authoritativeRate: state.playbackRate,
        isPlaying: state.isPlaying,
        currentlySoftCorrecting: softCorrectingRef.current,
        nowPerfMs: nowPerf,
        lastHardSeekPerfMs: lastHardSeekPerfRef.current,
      });

      softCorrectingRef.current = decision.nextSoftCorrecting;

      if (decision.action === 'hard_seek' && decision.seekToSec !== undefined) {
        lastHardSeekPerfRef.current = nowPerf;
        video.currentTime = decision.seekToSec;
        video.playbackRate = state.playbackRate;
      } else if (decision.action === 'soft_rate') {
        if (Math.abs(video.playbackRate - decision.targetRate) > 0.001) {
          video.playbackRate = decision.targetRate;
        }
      } else {
        if (Math.abs(video.playbackRate - state.playbackRate) > 0.001) {
          video.playbackRate = state.playbackRate;
        }
      }

      const syncStatus =
        decision.action === 'none'
          ? 'synchronized'
          : 'correcting';

      usePlaybackStore.getState().setSyncMetrics({
        syncStatus,
        estimatedDriftMs: Math.round(decision.driftMs),
      });
    };

    const interval = window.setInterval(
      runEvaluation,
      SYNC_DEFAULTS.DRIFT_EVALUATION_INTERVAL_MS,
    );

    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        void roomController.runClockSyncBurst(2).then(runEvaluation);
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);

    return () => {
      clearInterval(interval);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [viewingMode, localObjectUrl, videoRef, connectionStatus]);

  // Buffering & media telemetry listeners on the <video> element
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    const clearBufferingTimer = () => {
      if (bufferingTimerRef.current !== null) {
        clearTimeout(bufferingTimerRef.current);
        bufferingTimerRef.current = null;
      }
    };

    const onTimeUpdate = () => {
      usePlaybackStore.getState().setLocalTelemetry({
        currentTime: video.currentTime,
        duration: Number.isFinite(video.duration) ? video.duration : 0,
        isPlaying: !video.paused && !video.ended,
      });
    };

    const onLoadedMetadata = () => {
      usePlaybackStore.getState().setLocalTelemetry({
        duration: Number.isFinite(video.duration) ? video.duration : 0,
      });
    };

    const onWaiting = () => {
      if (viewingMode !== 'synchronized_local') return;
      usePlaybackStore.getState().setLocalTelemetry({ isBuffering: true });
      clearBufferingTimer();
      bufferingTimerRef.current = window.setTimeout(() => {
        if (!isBufferingReportedRef.current) {
          isBufferingReportedRef.current = true;
          roomController.reportBuffering(true);
        }
      }, SYNC_DEFAULTS.BUFFERING_DEBOUNCE_MS);
    };

    const onPlayingOrCanPlay = () => {
      usePlaybackStore.getState().setLocalTelemetry({
        isBuffering: false,
        isPlaying: !video.paused,
      });
      clearBufferingTimer();
      if (isBufferingReportedRef.current) {
        isBufferingReportedRef.current = false;
        roomController.reportBuffering(false);
      }
    };

    const onPause = () => {
      usePlaybackStore.getState().setLocalTelemetry({ isPlaying: false });
      clearBufferingTimer();
    };

    const onEnded = () => {
      usePlaybackStore.getState().setLocalTelemetry({ isPlaying: false });
      const snap = useRoomStore.getState().snapshot;
      const isHost = snap?.hostParticipantId === useRoomStore.getState().participantId;
      if (viewingMode === 'synchronized_local' && isHost && snap?.playbackState.isPlaying) {
        void roomController.sendPlaybackCommand({
          action: 'pause',
          position: Number.isFinite(video.duration) ? video.duration : video.currentTime,
        });
      }
    };

    const onError = () => {
      if (!video.getAttribute('src') && !video.srcObject) return;
      usePlaybackStore
        .getState()
        .setPlaybackError(
          'Playback error: the browser could not decode this media stream or codec. MP4 (H.264 + AAC) is recommended.',
        );
    };

    video.addEventListener('timeupdate', onTimeUpdate);
    video.addEventListener('loadedmetadata', onLoadedMetadata);
    video.addEventListener('waiting', onWaiting);
    video.addEventListener('stalled', onWaiting);
    video.addEventListener('playing', onPlayingOrCanPlay);
    video.addEventListener('canplay', onPlayingOrCanPlay);
    video.addEventListener('pause', onPause);
    video.addEventListener('ended', onEnded);
    video.addEventListener('error', onError);

    return () => {
      clearBufferingTimer();
      video.removeEventListener('timeupdate', onTimeUpdate);
      video.removeEventListener('loadedmetadata', onLoadedMetadata);
      video.removeEventListener('waiting', onWaiting);
      video.removeEventListener('stalled', onWaiting);
      video.removeEventListener('playing', onPlayingOrCanPlay);
      video.removeEventListener('canplay', onPlayingOrCanPlay);
      video.removeEventListener('pause', onPause);
      video.removeEventListener('ended', onEnded);
      video.removeEventListener('error', onError);
    };
  }, [videoRef, viewingMode]);
}
