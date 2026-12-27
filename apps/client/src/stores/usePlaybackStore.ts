import { create } from 'zustand';
import type {
  LocalMediaMetadata,
  MediaErrorCode,
  PlaybackState,
  ScheduledPlaybackAction,
} from '@cinetogether/shared';
import type { LoadedSubtitleTrack } from '@/lib/media/subtitles';

export type SyncHealthStatus =
  | 'synchronized'
  | 'correcting'
  | 'waiting'
  | 'reconnecting'
  | 'unavailable';

interface PlaybackStoreState {
  authoritativeState: PlaybackState | null;
  scheduledAction: ScheduledPlaybackAction | null;
  localFile: File | null;
  localObjectUrl: string | null;
  localMetadata: LocalMediaMetadata | null;
  localQuickHash: string | null;
  localFullHash: string | null;
  localHashProgress: number;
  isHashingFullFile: boolean;
  fileVerificationPaused: boolean;
  nativePlaybackTest: boolean;
  localCurrentTime: number;
  localDuration: number;
  isLocallyPlaying: boolean;
  isLocallyBuffering: boolean;
  autoplayBlocked: boolean;
  playbackError: string | null;
  playbackErrorCode: MediaErrorCode | null;
  probeDurationMs: number | null;
  syncStatus: SyncHealthStatus;
  estimatedDriftMs: number | null;
  lastSyncUpdateAt: number | null;
  subtitles: LoadedSubtitleTrack[];
  activeSubtitleId: string | null;
  guestPlaybackRequest: {
    participantId: string;
    displayName: string;
    action: 'play' | 'pause' | 'seek';
    position?: number;
    receivedAt: number;
  } | null;

  setAuthoritativeState: (state: PlaybackState) => void;
  setScheduledAction: (action: ScheduledPlaybackAction | null) => void;
  setLocalMedia: (params: {
    file: File | null;
    objectUrl: string | null;
    metadata: LocalMediaMetadata | null;
  }) => void;
  updateLocalMetadata: (metadata: LocalMediaMetadata) => void;
  setLocalHashes: (params: {
    quickHash?: string | null;
    fullHash?: string | null;
    progress?: number;
    isHashing?: boolean;
    paused?: boolean;
  }) => void;
  setNativePlaybackTest: (enabled: boolean) => void;
  setLocalTelemetry: (params: {
    currentTime?: number;
    duration?: number;
    isPlaying?: boolean;
    isBuffering?: boolean;
  }) => void;
  setAutoplayBlocked: (blocked: boolean) => void;
  setPlaybackError: (error: string | null, code?: MediaErrorCode | null) => void;
  setProbeDurationMs: (ms: number | null) => void;
  setSyncMetrics: (params: {
    syncStatus: SyncHealthStatus;
    estimatedDriftMs: number | null;
    lastSyncUpdateAt?: number;
  }) => void;
  addSubtitleTrack: (track: LoadedSubtitleTrack) => void;
  setActiveSubtitleId: (id: string | null) => void;
  setGuestPlaybackRequest: (req: PlaybackStoreState['guestPlaybackRequest']) => void;
  resetLocalMedia: () => void;
}

export const usePlaybackStore = create<PlaybackStoreState>((set, get) => ({
  authoritativeState: null,
  scheduledAction: null,
  localFile: null,
  localObjectUrl: null,
  localMetadata: null,
  localQuickHash: null,
  localFullHash: null,
  localHashProgress: 0,
  isHashingFullFile: false,
  fileVerificationPaused: false,
  nativePlaybackTest: false,
  localCurrentTime: 0,
  localDuration: 0,
  isLocallyPlaying: false,
  isLocallyBuffering: false,
  autoplayBlocked: false,
  playbackError: null,
  playbackErrorCode: null,
  probeDurationMs: null,
  syncStatus: 'waiting',
  estimatedDriftMs: null,
  lastSyncUpdateAt: null,
  subtitles: [],
  activeSubtitleId: null,
  guestPlaybackRequest: null,

  setAuthoritativeState: (authoritativeState) =>
    set({ authoritativeState, lastSyncUpdateAt: Date.now() }),

  setScheduledAction: (scheduledAction) => set({ scheduledAction }),

  setLocalMedia: ({ file, objectUrl, metadata }) => {
    const prevUrl = get().localObjectUrl;
    if (prevUrl && prevUrl !== objectUrl) {
      URL.revokeObjectURL(prevUrl);
    }
    set({
      localFile: file,
      localObjectUrl: objectUrl,
      localMetadata: metadata,
      localQuickHash: null,
      localFullHash: null,
      localHashProgress: 0,
      isHashingFullFile: false,
      fileVerificationPaused: false,
      localCurrentTime: 0,
      localDuration: metadata?.duration ?? 0,
      playbackError: null,
      playbackErrorCode: null,
      probeDurationMs: null,
      autoplayBlocked: false,
    });
  },

  updateLocalMetadata: (metadata) =>
    set((s) => ({
      localMetadata: metadata,
      localDuration: metadata.duration > 0 ? metadata.duration : s.localDuration,
    })),

  setLocalHashes: ({ quickHash, fullHash, progress, isHashing, paused }) =>
    set((s) => ({
      localQuickHash: quickHash !== undefined ? quickHash : s.localQuickHash,
      localFullHash: fullHash !== undefined ? fullHash : s.localFullHash,
      localHashProgress: progress !== undefined ? progress : s.localHashProgress,
      isHashingFullFile: isHashing !== undefined ? isHashing : s.isHashingFullFile,
      fileVerificationPaused: paused !== undefined ? paused : s.fileVerificationPaused,
    })),

  setNativePlaybackTest: (nativePlaybackTest) => set({ nativePlaybackTest }),

  setLocalTelemetry: ({ currentTime, duration, isPlaying, isBuffering }) =>
    set((s) => ({
      localCurrentTime: currentTime !== undefined ? currentTime : s.localCurrentTime,
      localDuration: duration !== undefined ? duration : s.localDuration,
      isLocallyPlaying: isPlaying !== undefined ? isPlaying : s.isLocallyPlaying,
      isLocallyBuffering: isBuffering !== undefined ? isBuffering : s.isLocallyBuffering,
    })),

  setAutoplayBlocked: (autoplayBlocked) => set({ autoplayBlocked }),
  setPlaybackError: (playbackError, playbackErrorCode = null) =>
    set({ playbackError, playbackErrorCode }),
  setProbeDurationMs: (probeDurationMs) => set({ probeDurationMs }),

  setSyncMetrics: ({ syncStatus, estimatedDriftMs, lastSyncUpdateAt }) =>
    set((s) => ({
      syncStatus,
      estimatedDriftMs,
      lastSyncUpdateAt: lastSyncUpdateAt ?? s.lastSyncUpdateAt,
    })),

  addSubtitleTrack: (track) =>
    set((s) => ({
      subtitles: [...s.subtitles, track],
      activeSubtitleId: track.id,
    })),

  setActiveSubtitleId: (activeSubtitleId) => set({ activeSubtitleId }),
  setGuestPlaybackRequest: (guestPlaybackRequest) => set({ guestPlaybackRequest }),

  resetLocalMedia: () => {
    const prevUrl = get().localObjectUrl;
    if (prevUrl) {
      URL.revokeObjectURL(prevUrl);
    }
    for (const sub of get().subtitles) {
      URL.revokeObjectURL(sub.objectUrl);
    }
    set({
      localFile: null,
      localObjectUrl: null,
      localMetadata: null,
      localQuickHash: null,
      localFullHash: null,
      localHashProgress: 0,
      isHashingFullFile: false,
      fileVerificationPaused: false,
      localCurrentTime: 0,
      localDuration: 0,
      isLocallyPlaying: false,
      isLocallyBuffering: false,
      autoplayBlocked: false,
      playbackError: null,
      playbackErrorCode: null,
      probeDurationMs: null,
      subtitles: [],
      activeSubtitleId: null,
      scheduledAction: null,
      guestPlaybackRequest: null,
    });
  },
}));
