import type {
  AckResponse,
  ActiveStreamInfo,
  ChatMessage,
  IceConfigurationPayload,
  ParticipantMediaState,
  ParticipantPublic,
  PlaybackState,
  ReactionBurst,
  RoomPermissions,
  RoomSessionCredentials,
  RoomSnapshot,
  ScheduledPlaybackAction,
  StreamingQualityPreset,
  ViewingMode,
  WebRtcControlPayload,
  WebRtcDescriptionPayload,
  WebRtcIceCandidatePayload,
} from '../types/index.js';

export interface ClientToServerEvents {
  'room:create': (
    payload: {
      displayName: string;
      roomName?: string;
      password?: string;
      maxParticipants?: number;
    },
    ack: (res: AckResponse<RoomSessionCredentials>) => void,
  ) => void;

  'room:join': (
    payload: {
      inviteToken: string;
      displayName: string;
      password?: string;
    },
    ack: (res: AckResponse<RoomSessionCredentials>) => void,
  ) => void;

  'room:resume': (
    payload: {
      roomId: string;
      participantId: string;
      sessionToken: string;
    },
    ack: (res: AckResponse<RoomSessionCredentials>) => void,
  ) => void;

  'room:leave': (ack?: (res: AckResponse) => void) => void;

  'room:permissions': (
    payload: Partial<RoomPermissions>,
    ack?: (res: AckResponse<RoomPermissions>) => void,
  ) => void;

  'room:transfer-host': (
    payload: { targetParticipantId: string },
    ack?: (res: AckResponse<{ hostParticipantId: string }>) => void,
  ) => void;

  'room:regenerate-invite': (
    ack?: (res: AckResponse<{ inviteToken: string }>) => void,
  ) => void;

  'media:mode-change': (
    payload: { mode: ViewingMode },
    ack?: (res: AckResponse<{ viewingMode: ViewingMode; mediaGeneration: number }>) => void,
  ) => void;

  'media:source-change': (
    payload: { mediaId: string; title: string },
    ack?: (res: AckResponse<{ mediaGeneration: number }>) => void,
  ) => void;

  'media:file-metadata': (
    payload: {
      mediaGeneration: number;
      metadata: {
        fileName: string;
        fileSize: number;
        mimeType: string;
        duration: number;
        width: number;
        height: number;
        codecCompatible: boolean;
        compatibilityNote?: string;
      };
    },
    ack?: (res: AckResponse) => void,
  ) => void;

  'media:file-verification': (
    payload: {
      mediaGeneration: number;
      quickHash: string | null;
      fullHash: string | null;
      fullHashProgress: number;
      cancelled?: boolean;
    },
    ack?: (res: AckResponse) => void,
  ) => void;

  'media:readiness': (
    payload: {
      mediaGeneration: number;
      readiness: ParticipantPublic['readiness'];
      errorMessage?: string;
    },
    ack?: (res: AckResponse) => void,
  ) => void;

  'media:buffering': (
    payload: {
      mediaGeneration: number;
      isBuffering: boolean;
    },
    ack?: (res: AckResponse) => void,
  ) => void;

  'media:confirm-mismatch': (
    payload: { mediaGeneration: number },
    ack?: (res: AckResponse) => void,
  ) => void;

  'media:stream-start': (
    payload: {
      mediaGeneration: number;
      mode: 'local_stream' | 'screen_share';
      quality: StreamingQualityPreset;
      hasAudio: boolean;
      title: string;
    },
    ack?: (res: AckResponse<{ activeStream: ActiveStreamInfo }>) => void,
  ) => void;

  'media:stream-stop': (
    payload: {
      mediaGeneration: number;
      reason?: string;
    },
    ack?: (res: AckResponse) => void,
  ) => void;

  'playback:command': (
    payload: {
      commandId: string;
      mediaGeneration: number;
      action: 'play' | 'pause' | 'seek' | 'rate' | 'scheduled_play';
      position?: number;
      playbackRate?: number;
      clientRttMs?: number;
    },
    ack?: (res: AckResponse<{ playbackState: PlaybackState }>) => void,
  ) => void;

  'playback:request-change': (
    payload: {
      mediaGeneration: number;
      action: 'play' | 'pause' | 'seek';
      position?: number;
    },
    ack?: (res: AckResponse) => void,
  ) => void;

  'playback:sync-request': (
    payload: { requestId: string; clientSendTime: number },
    ack: (res: {
      requestId: string;
      clientSendTime: number;
      serverReceiveTime: number;
      serverSendTime: number;
    }) => void,
  ) => void;

  'rtc:description': (
    payload: WebRtcDescriptionPayload,
    ack?: (res: AckResponse) => void,
  ) => void;

  'rtc:ice-candidate': (
    payload: WebRtcIceCandidatePayload,
    ack?: (res: AckResponse) => void,
  ) => void;

  'rtc:restart': (
    payload: WebRtcControlPayload,
    ack?: (res: AckResponse) => void,
  ) => void;

  'rtc:close': (
    payload: WebRtcControlPayload,
    ack?: (res: AckResponse) => void,
  ) => void;

  'rtc:refresh-ice': (
    ack: (res: AckResponse<IceConfigurationPayload>) => void,
  ) => void;

  'participant:media-state': (
    payload: {
      cameraEnabled: boolean;
      micEnabled: boolean;
      isSpeaking?: boolean;
    },
    ack?: (res: AckResponse) => void,
  ) => void;

  'chat:send': (
    payload: { clientMessageId: string; text: string },
    ack?: (res: AckResponse<{ message: ChatMessage }>) => void,
  ) => void;

  'reaction:send': (
    payload: { emoji: ReactionBurst['emoji'] },
    ack?: (res: AckResponse) => void,
  ) => void;
}

export interface ServerToClientEvents {
  'room:snapshot': (payload: { snapshot: RoomSnapshot }) => void;
  'room:participant-joined': (payload: { participant: ParticipantPublic }) => void;
  'room:participant-left': (payload: {
    participantId: string;
    reason: 'left' | 'disconnected' | 'expired';
  }) => void;
  'room:host-changed': (payload: { hostParticipantId: string }) => void;
  'room:permissions': (payload: { permissions: RoomPermissions }) => void;
  'room:expired': (payload: { roomId: string; reason: string }) => void;

  'media:mode-change': (payload: {
    viewingMode: ViewingMode;
    mediaGeneration: number;
    playbackState: PlaybackState;
  }) => void;
  'media:stream-start': (payload: { activeStream: ActiveStreamInfo }) => void;
  'media:stream-stop': (payload: { mediaGeneration: number; reason?: string }) => void;

  'playback:state': (payload: { playbackState: PlaybackState }) => void;
  'playback:scheduled-action': (payload: { scheduledAction: ScheduledPlaybackAction }) => void;
  'playback:guest-request': (payload: {
    participantId: string;
    displayName: string;
    action: 'play' | 'pause' | 'seek';
    position?: number;
  }) => void;

  'rtc:description': (payload: WebRtcDescriptionPayload) => void;
  'rtc:ice-candidate': (payload: WebRtcIceCandidatePayload) => void;
  'rtc:restart': (payload: WebRtcControlPayload) => void;
  'rtc:close': (payload: WebRtcControlPayload) => void;

  'participant:media-state': (payload: {
    participantId: string;
    mediaState: ParticipantMediaState;
  }) => void;
  'chat:message': (payload: { message: ChatMessage }) => void;
  'reaction:send': (payload: { reaction: ReactionBurst }) => void;
}
