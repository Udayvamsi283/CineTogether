import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { StreamingQualityPreset } from '@cinetogether/shared';
import type {
  HardwareDecodingMode,
  HdrOutputMode,
  PlaybackEnginePreference,
} from '@cinetogether/media-engine';
import type { WebcamQualityTarget } from '@/lib/webrtc/LocalMediaService';
import {
  BUBBLE_CONSTRAINTS,
  defaultBubblePositionForSlot,
  type BubblePosition,
} from '@/lib/playback/bubbleConstraints';

export interface UiPreferencesState {
  displayName: string;
  movieVolume: number;
  movieMuted: boolean;
  voiceVolume: number;
  notificationVolume: number;
  participantVolumes: Record<string, number>;
  participantMuted: Record<string, boolean>;
  audioDucking: boolean;
  pushToTalkEnabled: boolean;
  webcamQuality: WebcamQualityTarget;
  mirrorSelfPreview: boolean;
  showSpeakingRing: boolean;
  hideSelfBubble: boolean;
  bubblesGloballyHidden: boolean;
  hiddenBubbleIds: Record<string, boolean>;
  minimizedBubbleIds: Record<string, boolean>;
  bubblePositions: Record<string, BubblePosition>;
  defaultBubbleSize: number;
  preferredStreamQuality: StreamingQualityPreset;
  customStreamBitrateMbps: number | null;
  playbackEnginePreference: PlaybackEnginePreference;
  hwdec: HardwareDecodingMode;
  hdrMode: HdrOutputMode;
  objectFit: 'contain' | 'cover';
  theatreMode: boolean;
  chatOpen: boolean;
  diagnosticsOpen: boolean;
  settingsOpen: boolean;

  setDisplayName: (name: string) => void;
  setMovieVolume: (vol: number) => void;
  setMovieMuted: (muted: boolean) => void;
  setVoiceVolume: (vol: number) => void;
  setNotificationVolume: (vol: number) => void;
  setParticipantVolume: (participantId: string, vol: number) => void;
  setParticipantMuted: (participantId: string, muted: boolean) => void;
  setAudioDucking: (enabled: boolean) => void;
  setPushToTalkEnabled: (enabled: boolean) => void;
  setWebcamQuality: (quality: WebcamQualityTarget) => void;
  setMirrorSelfPreview: (mirror: boolean) => void;
  setShowSpeakingRing: (show: boolean) => void;
  setHideSelfBubble: (hide: boolean) => void;
  setBubblesGloballyHidden: (hidden: boolean) => void;
  toggleBubblesGloballyHidden: () => boolean;
  setBubbleHidden: (id: string, hidden: boolean) => void;
  setBubbleMinimized: (id: string, minimized: boolean) => void;
  setBubblePosition: (key: string, pos: BubblePosition) => void;
  setDefaultBubbleSize: (size: number) => void;
  resetBubblePositions: () => void;
  setPreferredStreamQuality: (quality: StreamingQualityPreset) => void;
  setCustomStreamBitrateMbps: (mbps: number | null) => void;
  setPlaybackEnginePreference: (pref: PlaybackEnginePreference) => void;
  setHwdec: (hwdec: HardwareDecodingMode) => void;
  setHdrMode: (hdr: HdrOutputMode) => void;
  setObjectFit: (fit: 'contain' | 'cover') => void;
  setTheatreMode: (enabled: boolean) => void;
  setChatOpen: (open: boolean) => void;
  setDiagnosticsOpen: (open: boolean) => void;
  setSettingsOpen: (open: boolean) => void;
  resetPreferences: () => void;
}

const DEFAULT_PREFS = {
  displayName: '',
  movieVolume: 0.9,
  movieMuted: false,
  voiceVolume: 0.95,
  notificationVolume: 0.5,
  participantVolumes: {},
  participantMuted: {},
  audioDucking: false,
  pushToTalkEnabled: false,
  webcamQuality: '480p' as WebcamQualityTarget,
  mirrorSelfPreview: true,
  showSpeakingRing: true,
  hideSelfBubble: false,
  bubblesGloballyHidden: false,
  hiddenBubbleIds: {},
  minimizedBubbleIds: {},
  bubblePositions: {
    self: defaultBubblePositionForSlot(0),
    remote: defaultBubblePositionForSlot(1),
  },
  defaultBubbleSize: BUBBLE_CONSTRAINTS.DEFAULT_SIZE,
  preferredStreamQuality: '720p' as StreamingQualityPreset,
  customStreamBitrateMbps: null as number | null,
  playbackEnginePreference: 'auto' as PlaybackEnginePreference,
  hwdec: 'auto-safe' as HardwareDecodingMode,
  hdrMode: 'auto' as HdrOutputMode,
  objectFit: 'contain' as const,
  theatreMode: false,
  chatOpen: false,
  diagnosticsOpen: false,
  settingsOpen: false,
};

export const useUiStore = create<UiPreferencesState>()(
  persist(
    (set) => ({
      ...DEFAULT_PREFS,

      setDisplayName: (displayName) => set({ displayName }),
      setMovieVolume: (movieVolume) => set({ movieVolume: Math.max(0, Math.min(1, movieVolume)) }),
      setMovieMuted: (movieMuted) => set({ movieMuted }),
      setVoiceVolume: (voiceVolume) => set({ voiceVolume: Math.max(0, Math.min(1, voiceVolume)) }),
      setNotificationVolume: (notificationVolume) =>
        set({ notificationVolume: Math.max(0, Math.min(1, notificationVolume)) }),
      setParticipantVolume: (participantId, vol) =>
        set((s) => ({
          participantVolumes: {
            ...s.participantVolumes,
            [participantId]: Math.max(0, Math.min(1, vol)),
          },
        })),
      setParticipantMuted: (participantId, muted) =>
        set((s) => ({
          participantMuted: { ...s.participantMuted, [participantId]: muted },
        })),
      setAudioDucking: (audioDucking) => set({ audioDucking }),
      setPushToTalkEnabled: (pushToTalkEnabled) => set({ pushToTalkEnabled }),
      setWebcamQuality: (webcamQuality) => set({ webcamQuality }),
      setMirrorSelfPreview: (mirrorSelfPreview) => set({ mirrorSelfPreview }),
      setShowSpeakingRing: (showSpeakingRing) => set({ showSpeakingRing }),
      setHideSelfBubble: (hideSelfBubble) => set({ hideSelfBubble }),
      setBubblesGloballyHidden: (bubblesGloballyHidden) => set({ bubblesGloballyHidden }),
      toggleBubblesGloballyHidden: () => {
        let nextVal = false;
        set((s) => {
          nextVal = !s.bubblesGloballyHidden;
          return { bubblesGloballyHidden: nextVal };
        });
        return nextVal;
      },
      setBubbleHidden: (id, hidden) =>
        set((s) => ({ hiddenBubbleIds: { ...s.hiddenBubbleIds, [id]: hidden } })),
      setBubbleMinimized: (id, minimized) =>
        set((s) => ({ minimizedBubbleIds: { ...s.minimizedBubbleIds, [id]: minimized } })),
      setBubblePosition: (key, pos) =>
        set((s) => ({ bubblePositions: { ...s.bubblePositions, [key]: pos } })),
      setDefaultBubbleSize: (defaultBubbleSize) =>
        set((s) => ({
          defaultBubbleSize,
          bubblePositions: {
            self: {
              ...(s.bubblePositions.self ?? defaultBubblePositionForSlot(0)),
              size: defaultBubbleSize,
            },
            remote: {
              ...(s.bubblePositions.remote ?? defaultBubblePositionForSlot(1)),
              size: defaultBubbleSize,
            },
          },
        })),
      resetBubblePositions: () =>
        set((s) => ({
          hiddenBubbleIds: {},
          minimizedBubbleIds: {},
          hideSelfBubble: false,
          bubblePositions: {
            self: { ...defaultBubblePositionForSlot(0), size: s.defaultBubbleSize },
            remote: { ...defaultBubblePositionForSlot(1), size: s.defaultBubbleSize },
          },
        })),
      setPreferredStreamQuality: (preferredStreamQuality) => set({ preferredStreamQuality }),
      setCustomStreamBitrateMbps: (customStreamBitrateMbps) => set({ customStreamBitrateMbps }),
      setPlaybackEnginePreference: (playbackEnginePreference) =>
        set({ playbackEnginePreference }),
      setHwdec: (hwdec) => set({ hwdec }),
      setHdrMode: (hdrMode) => set({ hdrMode }),
      setObjectFit: (objectFit) => set({ objectFit }),
      setTheatreMode: (theatreMode) => set({ theatreMode }),
      setChatOpen: (chatOpen) => set({ chatOpen }),
      setDiagnosticsOpen: (diagnosticsOpen) => set({ diagnosticsOpen }),
      setSettingsOpen: (settingsOpen) => set({ settingsOpen }),
      resetPreferences: () => set({ ...DEFAULT_PREFS }),
    }),
    {
      name: 'cinetogether.preferences.v1',
      partialize: (state) => ({
        displayName: state.displayName,
        movieVolume: state.movieVolume,
        movieMuted: state.movieMuted,
        voiceVolume: state.voiceVolume,
        notificationVolume: state.notificationVolume,
        audioDucking: state.audioDucking,
        pushToTalkEnabled: state.pushToTalkEnabled,
        webcamQuality: state.webcamQuality,
        mirrorSelfPreview: state.mirrorSelfPreview,
        showSpeakingRing: state.showSpeakingRing,
        hideSelfBubble: state.hideSelfBubble,
        defaultBubbleSize: state.defaultBubbleSize,
        bubblePositions: state.bubblePositions,
        preferredStreamQuality: state.preferredStreamQuality,
        customStreamBitrateMbps: state.customStreamBitrateMbps,
        playbackEnginePreference: state.playbackEnginePreference,
        hwdec: state.hwdec,
        hdrMode: state.hdrMode,
        objectFit: state.objectFit,
      }),
    },
  ),
);
