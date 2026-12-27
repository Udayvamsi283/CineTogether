export type ViewingMode = 'idle' | 'synchronized_local' | 'local_stream' | 'screen_share';

export type ParticipantRole = 'host' | 'guest';

export type ReadinessState =
  | 'waiting_for_file'
  | 'reading_metadata'
  | 'checking_compatibility'
  | 'verifying_file'
  | 'ready'
  | 'buffering'
  | 'error'
  | 'disconnected';

export type FileVerificationStatus =
  | 'unverified'
  | 'quick_match'
  | 'fully_verified'
  | 'mismatch';

export type StreamingQualityPreset = 'auto' | '720p' | '1080p' | '1440p' | '4k';

export type WebRtcPurpose = 'communication' | 'media';

export type MediaProbeStatus =
  | 'idle'
  | 'reading_metadata'
  | 'testing_playback'
  | 'ready'
  | 'partial'
  | 'unsupported'
  | 'timeout'
  | 'error'
  | 'cancelled';

export type MediaErrorCode =
  | 'MEDIA_METADATA_TIMEOUT'
  | 'MEDIA_PROBE_CANCELLED'
  | 'MEDIA_CONTAINER_UNSUPPORTED'
  | 'MEDIA_VIDEO_DECODE_FAILED'
  | 'MEDIA_AUDIO_DECODE_FAILED'
  | 'MEDIA_SOURCE_UNSUPPORTED'
  | 'MEDIA_AUTOPLAY_BLOCKED'
  | 'MEDIA_SOURCE_REPLACED'
  | 'MEDIA_CAPTURE_UNSUPPORTED'
  | 'MEDIA_CAPTURE_TRACK_TIMEOUT'
  | 'MEDIA_WEBRTC_NEGOTIATION_FAILED'
  | 'MEDIA_REMOTE_DECODE_FAILED';

export interface MediaAudioTrackInfo {
  index: number;
  codec: string;
  rawCodecId?: string;
  language?: string;
  label?: string;
  channels?: number;
  decodable?: boolean | 'unknown';
}

export interface MediaSubtitleTrackInfo {
  index: number;
  codec: string;
  rawCodecId?: string;
  language?: string;
  label?: string;
}

export interface LocalMediaMetadata {
  fileName: string;
  fileSize: number;
  mimeType: string;
  duration: number;
  width: number;
  height: number;
  codecCompatible: boolean;
  compatibilityNote?: string;
  container?: string;
  videoCodec?: string;
  videoProfile?: string;
  bitDepth?: number;
  chromaFormat?: string;
  frameRate?: number;
  videoBitrateKbps?: number;
  hdrFormat?: string;
  audioCodec?: string;
  audioTracks?: MediaAudioTrackInfo[];
  subtitleTracks?: MediaSubtitleTrackInfo[];
  videoDecodable?: boolean | 'unknown';
  audioDecodable?: boolean | 'unknown';
  probeStatus?: MediaProbeStatus;
  errorCode?: MediaErrorCode;
  activeEngine?: 'browser' | 'native_mpv';
  activeDecoder?: string;
}

export interface FileVerificationInfo {
  status: FileVerificationStatus;
  quickHash: string | null;
  fullHash: string | null;
  fullHashProgress: number; // 0 to 1
  comparedAgainstParticipantId?: string;
  mismatchReasons?: string[];
}

export interface ParticipantMediaState {
  cameraEnabled: boolean;
  micEnabled: boolean;
  isSpeaking: boolean;
}

export interface ParticipantPublic {
  id: string;
  displayName: string;
  role: ParticipantRole;
  connected: boolean;
  joinedAt: number;
  lastSeenAt: number;
  readiness: ReadinessState;
  readinessError?: string;
  mediaState: ParticipantMediaState;
  fileMetadata: LocalMediaMetadata | null;
  fileVerification: FileVerificationInfo | null;
}

export interface RoomPermissions {
  sharedPlaybackControls: boolean;
  pauseTogetherOnBuffering: boolean;
}

export interface PlaybackState {
  mediaId: string;
  mediaGeneration: number;
  isPlaying: boolean;
  /** Playback position in seconds at updatedAt. */
  position: number;
  playbackRate: number;
  /** Server Unix epoch timestamp in milliseconds. */
  updatedAt: number;
  revision: number;
}

export interface ScheduledPlaybackAction {
  actionId: string;
  mediaGeneration: number;
  action: 'play' | 'seek_and_play';
  targetPosition: number;
  playbackRate: number;
  /** Server Unix epoch timestamp in milliseconds when playback should start. */
  executeAtServerMs: number;
  revision: number;
}

export interface ActiveStreamInfo {
  sharerParticipantId: string;
  mode: 'local_stream' | 'screen_share';
  mediaGeneration: number;
  quality: StreamingQualityPreset;
  hasAudio: boolean;
  title: string;
}

export interface ChatMessage {
  id: string;
  kind: 'user' | 'system';
  participantId: string | null;
  displayName: string;
  text: string;
  timestamp: number;
}

export interface ReactionBurst {
  id: string;
  participantId: string;
  displayName: string;
  emoji: string;
  timestamp: number;
}

export interface RoomSnapshot {
  roomId: string;
  roomName: string;
  inviteToken?: string;
  hasPassword: boolean;
  maxParticipants: number;
  createdAt: number;
  expiresAt: number;
  viewingMode: ViewingMode;
  mediaGeneration: number;
  mediaTitle: string | null;
  mismatchConfirmedByHost: boolean;
  hostParticipantId: string;
  permissions: RoomPermissions;
  playbackState: PlaybackState;
  activeStream: ActiveStreamInfo | null;
  participants: ParticipantPublic[];
  chatHistory: ChatMessage[];
}

export interface IceServerConfig {
  urls: string | string[];
  username?: string;
  credential?: string;
}

export type TurnProviderKind = 'none' | 'coturn' | 'metered';

export interface IceConfigurationPayload {
  iceServers: IceServerConfig[];
  turnConfigured: boolean;
  turnProvider: TurnProviderKind;
  iceWarning?: string;
}

export interface RoomSessionCredentials {
  roomId: string;
  participantId: string;
  sessionToken: string;
  inviteToken?: string;
  iceServers: IceServerConfig[];
  turnConfigured?: boolean;
  turnProvider?: TurnProviderKind;
  iceWarning?: string;
  snapshot: RoomSnapshot;
}

export interface AckSuccess<T = void> {
  ok: true;
  data: T;
}

export interface AckError {
  ok: false;
  error: {
    code: string;
    message: string;
  };
}

export type AckResponse<T = void> = AckSuccess<T> | AckError;

export interface WebRtcDescriptionPayload {
  roomId: string;
  targetParticipantId: string;
  fromParticipantId?: string;
  purpose: WebRtcPurpose;
  peerGeneration: number;
  description: {
    type: 'offer' | 'answer';
    sdp: string;
  };
}

export interface WebRtcIceCandidatePayload {
  roomId: string;
  targetParticipantId: string;
  fromParticipantId?: string;
  purpose: WebRtcPurpose;
  peerGeneration: number;
  candidate: {
    candidate: string;
    sdpMid: string | null;
    sdpMLineIndex: number | null;
    usernameFragment?: string | null;
  };
}

export interface WebRtcControlPayload {
  roomId: string;
  targetParticipantId: string;
  fromParticipantId?: string;
  purpose: WebRtcPurpose;
  peerGeneration: number;
  reason?: string;
}
