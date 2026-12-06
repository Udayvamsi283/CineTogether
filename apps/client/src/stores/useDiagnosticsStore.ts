import { create } from 'zustand';
import type { ClockSyncStats } from '@/lib/synchronization/clockSync';
import type { RtcChannelStats } from '@/lib/webrtc/PeerConnectionManager';

interface DiagnosticsStoreState {
  clockSync: ClockSyncStats;
  communicationStats: RtcChannelStats | null;
  mediaStats: RtcChannelStats | null;

  setClockSync: (stats: ClockSyncStats) => void;
  setRtcStats: (comm: RtcChannelStats | null, media: RtcChannelStats | null) => void;
  resetDiagnostics: () => void;
}

const INITIAL_CLOCK: ClockSyncStats = {
  offsetMs: 0,
  rttMs: null,
  jitterMs: null,
  sampleCount: 0,
  isSynchronized: false,
};

export const useDiagnosticsStore = create<DiagnosticsStoreState>((set) => ({
  clockSync: INITIAL_CLOCK,
  communicationStats: null,
  mediaStats: null,

  setClockSync: (clockSync) => set({ clockSync }),
  setRtcStats: (communicationStats, mediaStats) => set({ communicationStats, mediaStats }),
  resetDiagnostics: () =>
    set({
      clockSync: INITIAL_CLOCK,
      communicationStats: null,
      mediaStats: null,
    }),
}));
