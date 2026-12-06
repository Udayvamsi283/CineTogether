import { useEffect, useRef } from 'react';
import { SYNC_DEFAULTS } from '@cinetogether/shared';
import { playbackDiagnostics } from '@/lib/diagnostics/playbackDiagnostics';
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
  // Narrowly scoped primitive selectors — never subscribe to whole snapshot or timeupdate here!
  const viewingMode = useRoomStore((s) => s.snapshot?.viewingMode ?? 'idle');
  const roomMediaGeneration = useRoomStore((s) => s.snapshot?.mediaGeneration ?? 0);
  const activeStreamSharerId = useRoomStore((s) => s.snapshot?.activeStream?.sharerParticipantId ?? null);
  const pauseTogetherOnBuffering = useRoomStore(
    (s) => s.snapshot?.permissions.pauseTogetherOnBuffering ?? false,
  );
  const localParticipantId = useRoomStore((s) => s.participantId);
  const connectionStatus = useRoomStore((s) => s.connectionStatus);

  const authoritativeState = usePlaybackStore((s) => s.authoritativeState);
  const scheduledAction = usePlaybackStore((s) => s.scheduledAction);
  const localObjectUrl = usePlaybackStore((s) => s.localObjectUrl);
  const nativePlaybackTest = usePlaybackStore((s) => s.nativePlaybackTest);

  const movieVolume = useUiStore((s) => s.movieVolume);
  const movieMuted = useUiStore((s) => s.movieMuted);
  const audioDucking = useUiStore((s) => s.audioDucking);
  const remoteSpeaking = useMediaStore((s) => s.remoteSpeaking);

  const softCorrectingRef = useRef(false);
  const hardDriftStreakRef = useRef(0);
  const lastHardSeekPerfRef = useRef(0);
  const lastSeekOrStartPerfRef = useRef(0);
  const scheduledTimerRef = useRef<number | null>(null);
  const bufferingTimerRef = useRef<number | null>(null);
  const isBufferingReportedRef = useRef(false);
  const lastAppliedRevisionRef = useRef<number>(0);
  const lastAppliedMediaGenRef = useRef<number>(0);
  const appliedScheduledActionIdRef = useRef<string | null>(null);
  const isWaitingForScheduledStartRef = useRef(false);

  const isStreamReceiver =
    (viewingMode === 'local_stream' || viewingMode === 'screen_share') &&
    activeStreamSharerId !== null &&
    activeStreamSharerId !== localParticipantId;

  // Apply personal movie volume + mute + optional audio ducking
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    const duckMultiplier = audioDucking && remoteSpeaking ? 0.28 : 1;
    useMediaStore.getState().setIsDuckingActive(audioDucking && remoteSpeaking);

    const effectiveVolume = Math.max(0, Math.min(1, movieVolume * duckMultiplier));

    if (viewingMode === 'local_stream' && !isStreamReceiver) {
      if (roomController.hasBoundStreamAudioFor(video)) {
        roomController.updateStreamMonitorVolume(effectiveVolume, movieMuted);
      } else {
        video.volume = effectiveVolume;
        video.muted = movieMuted;
      }
      return;
    }

    if (!isStreamReceiver && viewingMode === 'screen_share') {
      // Sharer's own preview stays muted to avoid audio echo
      return;
    }

    video.volume = effectiveVolume;
    video.muted = movieMuted;
  }, [videoRef, movieVolume, movieMuted, audioDucking, remoteSpeaking, viewingMode, isStreamReceiver]);

  // Execute each scheduled playback action AT MOST ONCE by actionId
  useEffect(() => {
    if (!scheduledAction || viewingMode !== 'synchronized_local' || nativePlaybackTest) {
      return;
    }

    const video = videoRef.current;
    if (!video || !localObjectUrl) return;
    if (scheduledAction.mediaGeneration !== roomMediaGeneration) return;
    if (appliedScheduledActionIdRef.current === scheduledAction.actionId) return;

    appliedScheduledActionIdRef.current = scheduledAction.actionId;

    if (scheduledTimerRef.current !== null) {
      clearTimeout(scheduledTimerRef.current);
      scheduledTimerRef.current = null;
    }

    const nowPerf = performance.now();
    const targetPerf = roomController.clockSync.serverTimeToLocalPerfNow(
      scheduledAction.executeAtServerMs,
      nowPerf,
    );
    const delayMs = Math.max(0, targetPerf - nowPerf);

    isWaitingForScheduledStartRef.current = delayMs > 16;
    lastSeekOrStartPerfRef.current = nowPerf;
    hardDriftStreakRef.current = 0;

    playbackDiagnostics.record({
      event: 'scheduled_action',
      video,
      estimatedServerMs: roomController.clockSync.estimateServerNow(nowPerf),
      revision: scheduledAction.revision,
      mediaGeneration: scheduledAction.mediaGeneration,
      expectedPosition: scheduledAction.targetPosition,
      reason: `Scheduled ${scheduledAction.action} in ${Math.round(delayMs)}ms`,
    });

    // Pre-seek only when meaningfully away from targetPosition
    if (Math.abs(video.currentTime - scheduledAction.targetPosition) > 0.2) {
      lastHardSeekPerfRef.current = nowPerf;
      video.currentTime = scheduledAction.targetPosition;
    }
    if (Math.abs(video.playbackRate - scheduledAction.playbackRate) > 0.004) {
      video.playbackRate = scheduledAction.playbackRate;
    }

    const actionToExecute = scheduledAction;

    const executeStart = () => {
      scheduledTimerRef.current = null;
      isWaitingForScheduledStartRef.current = false;
      const v = videoRef.current;
      if (!v) return;
      if (usePlaybackStore.getState().nativePlaybackTest) return;

      const execPerf = performance.now();
      const serverNow = roomController.clockSync.estimateServerNow(execPerf);
      lastSeekOrStartPerfRef.current = execPerf;

      const expected = computeExpectedPlaybackPosition(
        {
          mediaId: usePlaybackStore.getState().authoritativeState?.mediaId ?? 'movie',
          mediaGeneration: actionToExecute.mediaGeneration,
          isPlaying: true,
          position: actionToExecute.targetPosition,
          playbackRate: actionToExecute.playbackRate,
          updatedAt: actionToExecute.executeAtServerMs,
          revision: actionToExecute.revision,
        },
        serverNow,
        Number.isFinite(v.duration) ? v.duration : undefined,
      );

      if (Math.abs(v.currentTime - expected) > 0.25) {
        lastHardSeekPerfRef.current = execPerf;
        v.currentTime = expected;
      }
      if (Math.abs(v.playbackRate - actionToExecute.playbackRate) > 0.004) {
        v.playbackRate = actionToExecute.playbackRate;
      }

      // Consume and clear scheduledAction so periodic snapshots never re-trigger it
      usePlaybackStore.getState().setScheduledAction(null);
      roomController.pauseFileHashingForPlayback();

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
  }, [
    scheduledAction,
    viewingMode,
    roomMediaGeneration,
    localObjectUrl,
    nativePlaybackTest,
    videoRef,
  ]);

  // Cleanup scheduled timer on unmount or mode/source change
  useEffect(() => {
    return () => {
      if (scheduledTimerRef.current !== null) {
        clearTimeout(scheduledTimerRef.current);
        scheduledTimerRef.current = null;
      }
      isWaitingForScheduledStartRef.current = false;
    };
  }, [viewingMode, localObjectUrl]);

  // Apply authoritative state transitions ONLY ONCE per new accepted revision
  useEffect(() => {
    const video = videoRef.current;
    if (
      !video ||
      !authoritativeState ||
      viewingMode !== 'synchronized_local' ||
      !localObjectUrl ||
      nativePlaybackTest
    ) {
      return;
    }
    if (authoritativeState.mediaGeneration !== roomMediaGeneration) return;

    const isNewRevision =
      authoritativeState.revision !== lastAppliedRevisionRef.current ||
      authoritativeState.mediaGeneration !== lastAppliedMediaGenRef.current;

    if (!isNewRevision) {
      // Periodic canonical snapshot with same revision: let the 2000ms drift evaluator handle gentle checks
      return;
    }

    lastAppliedRevisionRef.current = authoritativeState.revision;
    lastAppliedMediaGenRef.current = authoritativeState.mediaGeneration;

    const nowPerf = performance.now();
    const serverNow = roomController.clockSync.estimateServerNow(nowPerf);
    const duration = Number.isFinite(video.duration) ? video.duration : undefined;

    if (!authoritativeState.isPlaying) {
      isWaitingForScheduledStartRef.current = false;
      if (scheduledTimerRef.current !== null) {
        clearTimeout(scheduledTimerRef.current);
        scheduledTimerRef.current = null;
      }
      if (!video.paused) {
        video.pause();
      }
      roomController.resumeFileHashingIfPaused();

      const targetPos = computeExpectedPlaybackPosition(authoritativeState, serverNow, duration);
      if (Math.abs(video.currentTime - targetPos) > 0.2) {
        lastHardSeekPerfRef.current = nowPerf;
        lastSeekOrStartPerfRef.current = nowPerf;
        video.currentTime = targetPos;
      }
      if (Math.abs(video.playbackRate - authoritativeState.playbackRate) > 0.004) {
        video.playbackRate = authoritativeState.playbackRate;
      }
      softCorrectingRef.current = false;
      hardDriftStreakRef.current = 0;
      usePlaybackStore.getState().setSyncMetrics({
        syncStatus: 'synchronized',
        estimatedDriftMs: 0,
      });
      return;
    }

    // Playing state whose effective start timestamp has already passed (e.g. join/resume mid-movie or rate change)
    if (serverNow >= authoritativeState.updatedAt && !isWaitingForScheduledStartRef.current) {
      const expected = computeExpectedPlaybackPosition(authoritativeState, serverNow, duration);
      if (Math.abs(video.currentTime - expected) > 0.45) {
        lastHardSeekPerfRef.current = nowPerf;
        lastSeekOrStartPerfRef.current = nowPerf;
        video.currentTime = expected;
      }
      if (Math.abs(video.playbackRate - authoritativeState.playbackRate) > 0.004) {
        video.playbackRate = authoritativeState.playbackRate;
      }
      if (video.paused && !usePlaybackStore.getState().autoplayBlocked) {
        lastSeekOrStartPerfRef.current = nowPerf;
        roomController.pauseFileHashingForPlayback();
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
  }, [
    authoritativeState,
    viewingMode,
    roomMediaGeneration,
    localObjectUrl,
    nativePlaybackTest,
    videoRef,
  ]);

  // Periodic gentle drift evaluation loop (every 2000ms) + visibilitychange resync
  useEffect(() => {
    if (viewingMode !== 'synchronized_local' || !localObjectUrl || nativePlaybackTest) {
      return;
    }

    const runEvaluation = () => {
      const video = videoRef.current;
      const state = usePlaybackStore.getState().authoritativeState;
      const snap = useRoomStore.getState().snapshot;
      if (!video || !state || !snap || state.mediaGeneration !== snap.mediaGeneration) return;
      if (usePlaybackStore.getState().nativePlaybackTest) return;

      if (useRoomStore.getState().connectionStatus !== 'connected') {
        usePlaybackStore.getState().setSyncMetrics({
          syncStatus: 'reconnecting',
          estimatedDriftMs: usePlaybackStore.getState().estimatedDriftMs,
        });
        return;
      }

      const nowPerf = performance.now();
      const serverNow = roomController.clockSync.estimateServerNow(nowPerf);

      // Do not evaluate drift before a scheduled start timestamp arrives
      if (state.isPlaying && (serverNow < state.updatedAt || isWaitingForScheduledStartRef.current)) {
        usePlaybackStore.getState().setSyncMetrics({
          syncStatus: 'waiting',
          estimatedDriftMs: 0,
        });
        return;
      }

      const duration = Number.isFinite(video.duration) ? video.duration : undefined;
      const expectedSec = computeExpectedPlaybackPosition(state, serverNow, duration);

      // Ensure video is playing if authoritative state is playing (and not blocked or waiting on scheduled start)
      if (
        state.isPlaying &&
        video.paused &&
        !video.ended &&
        !usePlaybackStore.getState().autoplayBlocked &&
        nowPerf - lastSeekOrStartPerfRef.current >= 800
      ) {
        roomController.pauseFileHashingForPlayback();
        void video
          .play()
          .then(() => usePlaybackStore.getState().setAutoplayBlocked(false))
          .catch((err: unknown) => {
            if (err instanceof DOMException && err.name === 'NotAllowedError') {
              usePlaybackStore.getState().setAutoplayBlocked(true);
            }
          });
      }

      const decision = evaluateDriftCorrection({
        currentTimeSec: video.currentTime,
        expectedTimeSec: expectedSec,
        authoritativeRate: state.playbackRate,
        isPlaying: state.isPlaying,
        isVideoSeeking: video.seeking,
        readyState: video.readyState,
        currentlySoftCorrecting: softCorrectingRef.current,
        consecutiveHardDriftSamples: hardDriftStreakRef.current,
        nowPerfMs: nowPerf,
        lastHardSeekPerfMs: lastHardSeekPerfRef.current,
        lastSeekOrStartPerfMs: lastSeekOrStartPerfRef.current,
      });

      softCorrectingRef.current = decision.nextSoftCorrecting;
      hardDriftStreakRef.current = decision.nextHardDriftStreak;

      if (decision.action === 'hard_seek' && decision.seekToSec !== undefined) {
        lastHardSeekPerfRef.current = nowPerf;
        lastSeekOrStartPerfRef.current = nowPerf;
        playbackDiagnostics.record({
          event: 'hard_seek',
          video,
          estimatedServerMs: serverNow,
          revision: state.revision,
          mediaGeneration: state.mediaGeneration,
          expectedPosition: decision.seekToSec,
          driftMs: decision.driftMs,
          reason: decision.reason,
        });
        video.currentTime = decision.seekToSec;
        if (Math.abs(video.playbackRate - state.playbackRate) > 0.004) {
          video.playbackRate = state.playbackRate;
        }
      } else if (decision.action === 'soft_rate') {
        if (Math.abs(video.playbackRate - decision.targetRate) > 0.004) {
          playbackDiagnostics.record({
            event: 'soft_correction',
            video,
            estimatedServerMs: serverNow,
            revision: state.revision,
            mediaGeneration: state.mediaGeneration,
            expectedPosition: expectedSec,
            driftMs: decision.driftMs,
            reason: `${decision.reason}: rate -> ${decision.targetRate}`,
          });
          video.playbackRate = decision.targetRate;
        }
      } else if (Math.abs(video.playbackRate - state.playbackRate) > 0.004) {
        video.playbackRate = state.playbackRate;
      }

      const syncStatus =
        decision.action === 'none' ? 'synchronized' : 'correcting';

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
  }, [viewingMode, localObjectUrl, nativePlaybackTest, videoRef, connectionStatus]);

  // Video element lifecycle telemetry + guarded buffering detection
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    playbackDiagnostics.record({
      event: 'video_mount',
      video,
      reason: `Video listeners bound (${viewingMode})`,
    });

    const clearBufferingTimer = () => {
      if (bufferingTimerRef.current !== null) {
        clearTimeout(bufferingTimerRef.current);
        bufferingTimerRef.current = null;
      }
    };

    const diagRecord = (
      event:
        | 'play'
        | 'playing'
        | 'pause'
        | 'waiting'
        | 'stalled'
        | 'seeking'
        | 'seeked'
        | 'loadedmetadata'
        | 'loadeddata'
        | 'canplay'
        | 'canplaythrough'
        | 'ratechange'
        | 'ended'
        | 'error',
      reason: string,
    ) => {
      const state = usePlaybackStore.getState().authoritativeState;
      const serverNow = roomController.clockSync.estimateServerNow();
      const expected =
        state && viewingMode === 'synchronized_local'
          ? computeExpectedPlaybackPosition(
              state,
              serverNow,
              Number.isFinite(video.duration) ? video.duration : undefined,
            )
          : null;
      playbackDiagnostics.record({
        event,
        video,
        estimatedServerMs: serverNow,
        revision: state?.revision ?? null,
        mediaGeneration: state?.mediaGeneration ?? null,
        expectedPosition: expected,
        driftMs: expected !== null ? (video.currentTime - expected) * 1000 : null,
        reason,
      });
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
      diagRecord('loadedmetadata', 'Browser loaded media metadata');
    };

    const onLoadedData = () => diagRecord('loadeddata', 'First video frame decoded');
    const onCanPlay = () => {
      usePlaybackStore.getState().setLocalTelemetry({
        isBuffering: false,
        isPlaying: !video.paused,
      });
      clearBufferingTimer();
      if (isBufferingReportedRef.current) {
        isBufferingReportedRef.current = false;
        roomController.reportBuffering(false);
        diagRecord('buffering_report' as never, 'Cleared buffering state on canplay');
      }
      diagRecord('canplay', 'Browser can play media');
    };
    const onCanPlayThrough = () => diagRecord('canplaythrough', 'Browser reports canplaythrough');
    const onPlay = () => diagRecord('play', 'HTMLMediaElement play event');
    const onRateChange = () => diagRecord('ratechange', `rate -> ${video.playbackRate}`);

    const onSeeking = () => {
      lastSeekOrStartPerfRef.current = performance.now();
      clearBufferingTimer();
      diagRecord('seeking', 'Browser started seeking');
    };

    const onSeeked = () => {
      lastSeekOrStartPerfRef.current = performance.now();
      clearBufferingTimer();
      diagRecord('seeked', 'Browser completed seeking');
    };

    const handlePotentialStarvation = (sourceEvent: 'waiting' | 'stalled') => {
      diagRecord(sourceEvent, `HTMLMediaElement ${sourceEvent}`);

      if (viewingMode !== 'synchronized_local') return;
      if (usePlaybackStore.getState().nativePlaybackTest) return;

      const authState = usePlaybackStore.getState().authoritativeState;
      const isExpectedPlaying = Boolean(authState?.isPlaying);
      const nowPerf = performance.now();
      const inStabilization =
        nowPerf - lastSeekOrStartPerfRef.current < SYNC_DEFAULTS.POST_SEEK_STABILIZATION_MS;

      // Never treat seeking, paused, ended, initial load, or post-seek stabilization as genuine buffering
      if (
        !isExpectedPlaying ||
        video.paused ||
        video.seeking ||
        video.ended ||
        inStabilization ||
        !video.getAttribute('src')
      ) {
        return;
      }

      if (video.readyState < 3) {
        usePlaybackStore.getState().setLocalTelemetry({ isBuffering: true });
      }

      if (!pauseTogetherOnBuffering) {
        return;
      }

      clearBufferingTimer();
      const timeAtWaitStart = video.currentTime;
      bufferingTimerRef.current = window.setTimeout(() => {
        const currentAuth = usePlaybackStore.getState().authoritativeState;
        const stillStarved =
          Boolean(currentAuth?.isPlaying) &&
          !video.paused &&
          !video.seeking &&
          !video.ended &&
          video.readyState < 3 &&
          Math.abs(video.currentTime - timeAtWaitStart) < 0.15;

        if (stillStarved && !isBufferingReportedRef.current) {
          isBufferingReportedRef.current = true;
          playbackDiagnostics.record({
            event: 'buffering_report',
            video,
            revision: currentAuth?.revision ?? null,
            mediaGeneration: currentAuth?.mediaGeneration ?? null,
            reason: `Sustained playback starvation (${SYNC_DEFAULTS.BUFFERING_DEBOUNCE_MS}ms without progress)`,
          });
          roomController.reportBuffering(true);
        }
      }, SYNC_DEFAULTS.BUFFERING_DEBOUNCE_MS);
    };

    const onWaiting = () => handlePotentialStarvation('waiting');
    const onStalled = () => handlePotentialStarvation('stalled');

    const onPlaying = () => {
      usePlaybackStore.getState().setLocalTelemetry({
        isBuffering: false,
        isPlaying: true,
      });
      clearBufferingTimer();
      if (isBufferingReportedRef.current) {
        isBufferingReportedRef.current = false;
        roomController.reportBuffering(false);
      }
      diagRecord('playing', 'Playback actively advancing');
    };

    const onPause = () => {
      usePlaybackStore.getState().setLocalTelemetry({ isPlaying: false });
      clearBufferingTimer();
      roomController.resumeFileHashingIfPaused();
      diagRecord('pause', 'HTMLMediaElement paused');
    };

    const onEnded = () => {
      usePlaybackStore.getState().setLocalTelemetry({ isPlaying: false });
      clearBufferingTimer();
      roomController.resumeFileHashingIfPaused();
      diagRecord('ended', 'Media reached end');
      if (usePlaybackStore.getState().nativePlaybackTest) return;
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
      diagRecord('error', `Media error code=${video.error?.code ?? 'unknown'}`);
      usePlaybackStore
        .getState()
        .setPlaybackError(
          'Playback error: the browser could not decode this media stream or codec. MP4 (H.264 + AAC) is recommended.',
        );
    };

    video.addEventListener('timeupdate', onTimeUpdate);
    video.addEventListener('loadedmetadata', onLoadedMetadata);
    video.addEventListener('loadeddata', onLoadedData);
    video.addEventListener('canplay', onCanPlay);
    video.addEventListener('canplaythrough', onCanPlayThrough);
    video.addEventListener('play', onPlay);
    video.addEventListener('playing', onPlaying);
    video.addEventListener('pause', onPause);
    video.addEventListener('seeking', onSeeking);
    video.addEventListener('seeked', onSeeked);
    video.addEventListener('ratechange', onRateChange);
    video.addEventListener('waiting', onWaiting);
    video.addEventListener('stalled', onStalled);
    video.addEventListener('ended', onEnded);
    video.addEventListener('error', onError);

    return () => {
      clearBufferingTimer();
      playbackDiagnostics.record({
        event: 'video_unmount',
        video,
        reason: `Video listeners unbound (${viewingMode})`,
      });
      video.removeEventListener('timeupdate', onTimeUpdate);
      video.removeEventListener('loadedmetadata', onLoadedMetadata);
      video.removeEventListener('loadeddata', onLoadedData);
      video.removeEventListener('canplay', onCanPlay);
      video.removeEventListener('canplaythrough', onCanPlayThrough);
      video.removeEventListener('play', onPlay);
      video.removeEventListener('playing', onPlaying);
      video.removeEventListener('pause', onPause);
      video.removeEventListener('seeking', onSeeking);
      video.removeEventListener('seeked', onSeeked);
      video.removeEventListener('ratechange', onRateChange);
      video.removeEventListener('waiting', onWaiting);
      video.removeEventListener('stalled', onStalled);
      video.removeEventListener('ended', onEnded);
      video.removeEventListener('error', onError);
    };
  }, [videoRef, viewingMode, pauseTogetherOnBuffering]);
}
