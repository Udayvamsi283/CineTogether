import { create } from 'zustand';
import type { MediaDeviceOption } from '@/lib/webrtc/LocalMediaService';

export type MediaStreamStage =
  | 'idle'
  | 'waiting_source'
  | 'capturing'
  | 'negotiating'
  | 'connecting'
  | 'sending'
  | 'receiving'
  | 'blocked'
  | 'failed';

interface MediaStoreState {
  cameraEnabled: boolean;
  micEnabled: boolean;
  localSpeaking: boolean;
  remoteSpeaking: boolean;
  cameras: MediaDeviceOption[];
  microphones: MediaDeviceOption[];
  selectedCameraId: string;
  selectedMicrophoneId: string;
  mediaError: string | null;
  commConnectionState: RTCPeerConnectionState | 'closed' | 'idle';
  commIceState: RTCIceConnectionState | 'closed' | 'idle';
  mediaConnectionState: RTCPeerConnectionState | 'closed' | 'idle';
  mediaIceState: RTCIceConnectionState | 'closed' | 'idle';
  forceTurnRelay: boolean;
  streamStage: MediaStreamStage;
  screenShareAudioWarning: string | null;
  echoWarning: boolean;
  isDuckingActive: boolean;

  setCameraEnabled: (enabled: boolean) => void;
  setMicEnabled: (enabled: boolean) => void;
  setLocalSpeaking: (speaking: boolean) => void;
  setRemoteSpeaking: (speaking: boolean) => void;
  setDevices: (cameras: MediaDeviceOption[], microphones: MediaDeviceOption[]) => void;
  setSelectedCameraId: (id: string) => void;
  setSelectedMicrophoneId: (id: string) => void;
  setMediaError: (err: string | null) => void;
  setCommConnectionState: (state: RTCPeerConnectionState | 'closed' | 'idle') => void;
  setCommIceState: (state: RTCIceConnectionState | 'closed' | 'idle') => void;
  setMediaConnectionState: (state: RTCPeerConnectionState | 'closed' | 'idle') => void;
  setMediaIceState: (state: RTCIceConnectionState | 'closed' | 'idle') => void;
  setForceTurnRelay: (force: boolean) => void;
  setStreamStage: (stage: MediaStreamStage) => void;
  setScreenShareAudioWarning: (msg: string | null) => void;
  setEchoWarning: (warn: boolean) => void;
  setIsDuckingActive: (active: boolean) => void;
  resetMediaStates: () => void;
}

export const useMediaStore = create<MediaStoreState>((set) => ({
  cameraEnabled: false,
  micEnabled: false,
  localSpeaking: false,
  remoteSpeaking: false,
  cameras: [],
  microphones: [],
  selectedCameraId: '',
  selectedMicrophoneId: '',
  mediaError: null,
  commConnectionState: 'idle',
  commIceState: 'idle',
  mediaConnectionState: 'idle',
  mediaIceState: 'idle',
  forceTurnRelay: false,
  streamStage: 'idle',
  screenShareAudioWarning: null,
  echoWarning: false,
  isDuckingActive: false,

  setCameraEnabled: (cameraEnabled) => set({ cameraEnabled }),
  setMicEnabled: (micEnabled) => set({ micEnabled }),
  setLocalSpeaking: (localSpeaking) => set({ localSpeaking }),
  setRemoteSpeaking: (remoteSpeaking) => set({ remoteSpeaking }),
  setDevices: (cameras, microphones) => set({ cameras, microphones }),
  setSelectedCameraId: (selectedCameraId) => set({ selectedCameraId }),
  setSelectedMicrophoneId: (selectedMicrophoneId) => set({ selectedMicrophoneId }),
  setMediaError: (mediaError) => set({ mediaError }),
  setCommConnectionState: (commConnectionState) => set({ commConnectionState }),
  setCommIceState: (commIceState) => set({ commIceState }),
  setMediaConnectionState: (mediaConnectionState) => set({ mediaConnectionState }),
  setMediaIceState: (mediaIceState) => set({ mediaIceState }),
  setForceTurnRelay: (forceTurnRelay) => set({ forceTurnRelay }),
  setStreamStage: (streamStage) => set({ streamStage }),
  setScreenShareAudioWarning: (screenShareAudioWarning) => set({ screenShareAudioWarning }),
  setEchoWarning: (echoWarning) => set({ echoWarning }),
  setIsDuckingActive: (isDuckingActive) => set({ isDuckingActive }),
  resetMediaStates: () =>
    set({
      cameraEnabled: false,
      micEnabled: false,
      localSpeaking: false,
      remoteSpeaking: false,
      mediaError: null,
      commConnectionState: 'idle',
      commIceState: 'idle',
      mediaConnectionState: 'idle',
      mediaIceState: 'idle',
      forceTurnRelay: false,
      streamStage: 'idle',
      screenShareAudioWarning: null,
      isDuckingActive: false,
    }),
}));
