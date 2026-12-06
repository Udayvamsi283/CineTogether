import { z } from 'zod';
import { REACTION_EMOJIS, ROOM_LIMITS } from '../constants/index.js';

export const viewingModeSchema = z.enum([
  'idle',
  'synchronized_local',
  'local_stream',
  'screen_share',
]);

export const readinessStateSchema = z.enum([
  'waiting_for_file',
  'reading_metadata',
  'checking_compatibility',
  'verifying_file',
  'ready',
  'buffering',
  'error',
  'disconnected',
]);

export const fileVerificationStatusSchema = z.enum([
  'unverified',
  'quick_match',
  'fully_verified',
  'mismatch',
]);

export const streamingQualityPresetSchema = z.enum([
  'auto',
  '720p',
  '1080p',
  '1440p',
  '4k',
]);

export const webrtcPurposeSchema = z.enum(['communication', 'media']);

export const createRoomSchema = z.object({
  displayName: z
    .string()
    .trim()
    .min(1, 'Display name is required')
    .max(ROOM_LIMITS.MAX_DISPLAY_NAME_LENGTH),
  roomName: z
    .string()
    .trim()
    .min(1)
    .max(ROOM_LIMITS.MAX_ROOM_NAME_LENGTH)
    .optional(),
  password: z
    .string()
    .min(1)
    .max(ROOM_LIMITS.MAX_PASSWORD_LENGTH)
    .optional(),
  maxParticipants: z
    .number()
    .int()
    .min(2)
    .max(ROOM_LIMITS.MAX_CONFIGURABLE_CAPACITY)
    .optional(),
});

export const joinRoomSchema = z.object({
  inviteToken: z.string().trim().min(6).max(128),
  displayName: z
    .string()
    .trim()
    .min(1, 'Display name is required')
    .max(ROOM_LIMITS.MAX_DISPLAY_NAME_LENGTH),
  password: z.string().max(ROOM_LIMITS.MAX_PASSWORD_LENGTH).optional(),
});

export const resumeRoomSchema = z.object({
  roomId: z.string().trim().min(4).max(64),
  participantId: z.string().trim().min(4).max(64),
  sessionToken: z.string().trim().min(16).max(256),
});

export const updatePermissionsSchema = z.object({
  sharedPlaybackControls: z.boolean().optional(),
  pauseTogetherOnBuffering: z.boolean().optional(),
});

export const transferHostSchema = z.object({
  targetParticipantId: z.string().trim().min(4).max(64),
});

export const modeChangeSchema = z.object({
  mode: viewingModeSchema,
});

export const sourceChangeSchema = z.object({
  mediaId: z.string().trim().min(1).max(128),
  title: z.string().trim().min(1).max(ROOM_LIMITS.MAX_MEDIA_TITLE_LENGTH),
});

export const fileMetadataSchema = z.object({
  mediaGeneration: z.number().int().nonnegative(),
  metadata: z.object({
    fileName: z.string().trim().min(1).max(300),
    fileSize: z.number().nonnegative().finite(),
    mimeType: z.string().max(120),
    duration: z.number().nonnegative().finite(),
    width: z.number().int().nonnegative(),
    height: z.number().int().nonnegative(),
    codecCompatible: z.boolean(),
    compatibilityNote: z.string().max(300).optional(),
  }),
});

export const fileVerificationUpdateSchema = z.object({
  mediaGeneration: z.number().int().nonnegative(),
  quickHash: z.string().max(128).nullable(),
  fullHash: z.string().max(128).nullable(),
  fullHashProgress: z.number().min(0).max(1),
  cancelled: z.boolean().optional(),
});

export const readinessUpdateSchema = z.object({
  mediaGeneration: z.number().int().nonnegative(),
  readiness: readinessStateSchema,
  errorMessage: z.string().max(300).optional(),
});

export const bufferingUpdateSchema = z.object({
  mediaGeneration: z.number().int().nonnegative(),
  isBuffering: z.boolean(),
});

export const streamStartSchema = z.object({
  mediaGeneration: z.number().int().nonnegative(),
  mode: z.enum(['local_stream', 'screen_share']),
  quality: streamingQualityPresetSchema,
  hasAudio: z.boolean(),
  title: z.string().trim().min(1).max(ROOM_LIMITS.MAX_MEDIA_TITLE_LENGTH),
});

export const streamStopSchema = z.object({
  mediaGeneration: z.number().int().nonnegative(),
  reason: z.string().max(200).optional(),
});

export const confirmMismatchSchema = z.object({
  mediaGeneration: z.number().int().nonnegative(),
});

export const playbackCommandSchema = z.object({
  commandId: z.string().trim().min(4).max(64),
  mediaGeneration: z.number().int().nonnegative(),
  action: z.enum(['play', 'pause', 'seek', 'rate', 'scheduled_play']),
  position: z.number().nonnegative().finite().optional(),
  playbackRate: z.number().min(0.25).max(4).finite().optional(),
  clientRttMs: z.number().nonnegative().max(10000).optional(),
});

export const playbackChangeRequestSchema = z.object({
  mediaGeneration: z.number().int().nonnegative(),
  action: z.enum(['play', 'pause', 'seek']),
  position: z.number().nonnegative().finite().optional(),
});

export const syncPingSchema = z.object({
  requestId: z.string().trim().min(1).max(64),
  clientSendTime: z.number().finite(),
});

export const webrtcDescriptionSchema = z.object({
  roomId: z.string().trim().min(4).max(64),
  targetParticipantId: z.string().trim().min(4).max(64),
  purpose: webrtcPurposeSchema,
  peerGeneration: z.number().int().nonnegative(),
  description: z.object({
    type: z.enum(['offer', 'answer']),
    sdp: z.string().min(1).max(200_000),
  }),
});

export const webrtcIceCandidateSchema = z.object({
  roomId: z.string().trim().min(4).max(64),
  targetParticipantId: z.string().trim().min(4).max(64),
  purpose: webrtcPurposeSchema,
  peerGeneration: z.number().int().nonnegative(),
  candidate: z.object({
    candidate: z.string().max(4096),
    sdpMid: z.string().max(64).nullable(),
    sdpMLineIndex: z.number().int().nonnegative().nullable(),
    usernameFragment: z.string().max(256).nullable().optional(),
  }),
});

export const webrtcControlSchema = z.object({
  roomId: z.string().trim().min(4).max(64),
  targetParticipantId: z.string().trim().min(4).max(64),
  purpose: webrtcPurposeSchema,
  peerGeneration: z.number().int().nonnegative(),
  reason: z.string().max(200).optional(),
});

export const participantMediaStateSchema = z.object({
  cameraEnabled: z.boolean(),
  micEnabled: z.boolean(),
  isSpeaking: z.boolean().optional(),
});

export const chatSendSchema = z.object({
  clientMessageId: z.string().trim().min(4).max(64),
  text: z
    .string()
    .trim()
    .min(1, 'Message cannot be empty')
    .max(ROOM_LIMITS.MAX_CHAT_MESSAGE_LENGTH),
});

export const reactionSendSchema = z.object({
  emoji: z.enum(REACTION_EMOJIS),
});
