import { create } from 'zustand';
import type {
  ConversionJobState,
  DesktopRuntimeStatus,
} from '@/lib/desktop/desktopBridge';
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
  pushToTalkKeyHeld: boolean;
  effectiveMicrophoneEnabled: boolean;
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
  desktopRuntime: DesktopRuntimeStatus | null;
  conversionJob: ConversionJobState | null;

  setCameraEnabled: (enabled: boolean) => void;
  setMicEnabled: (enabled: boolean) => void;
  setPushToTalkKeyHeld: (held: boolean) => void;
  setEffectiveMicrophoneEnabled: (enabled: boolean) => void;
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
  setDesktopRuntime: (status: DesktopRuntimeStatus | null) => void;
  setConversionJob: (job: ConversionJobState | null) => void;
  resetMediaStates: () => void;
}

export const useMediaStore = create<MediaStoreState>((set) => ({
  cameraEnabled: false,
  micEnabled: false,
  pushToTalkKeyHeld: false,
  effectiveMicrophoneEnabled: false,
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
  desktopRuntime: null,
  conversionJob: null,

  setCameraEnabled: (cameraEnabled) => set({ cameraEnabled }),
  setMicEnabled: (micEnabled) => set({ micEnabled }),
  setPushToTalkKeyHeld: (pushToTalkKeyHeld) => set({ pushToTalkKeyHeld }),
  setEffectiveMicrophoneEnabled: (effectiveMicrophoneEnabled) =>
    set({ effectiveMicrophoneEnabled }),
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
  setDesktopRuntime: (desktopRuntime) => set({ desktopRuntime }),
  setConversionJob: (conversionJob) => set({ conversionJob }),
  resetMediaStates: () =>
    set({
      cameraEnabled: false,
      micEnabled: false,
      pushToTalkKeyHeld: false,
      effectiveMicrophoneEnabled: false,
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
      conversionJob: null,
    }),
}));
