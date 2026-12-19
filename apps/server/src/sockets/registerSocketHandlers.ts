import type { Server, Socket } from 'socket.io';
import {
  bufferingUpdateSchema,
  chatSendSchema,
  confirmMismatchSchema,
  createRoomSchema,
  fileMetadataSchema,
  fileVerificationUpdateSchema,
  joinRoomSchema,
  modeChangeSchema,
  participantMediaStateSchema,
  playbackChangeRequestSchema,
  playbackCommandSchema,
  reactionSendSchema,
  readinessUpdateSchema,
  resumeRoomSchema,
  sourceChangeSchema,
  streamStartSchema,
  streamStopSchema,
  syncPingSchema,
  transferHostSchema,
  updatePermissionsSchema,
  webrtcControlSchema,
  webrtcDescriptionSchema,
  webrtcIceCandidateSchema,
  type AckResponse,
  type ClientToServerEvents,
  type ServerToClientEvents,
} from '@cinetogether/shared';
import type { ServerConfig } from '../config/env.js';
import { TokenBucketRateLimiter } from '../middleware/rateLimiter.js';
import { RoomError, RoomManager } from '../rooms/RoomManager.js';
import { IceServerService } from '../services/iceService.js';
import { generateId } from '../utils/crypto.js';
import { logger } from '../utils/logger.js';

interface SocketSessionData {
  roomId?: string;
  participantId?: string;
}

type TypedServer = Server<ClientToServerEvents, ServerToClientEvents, Record<string, never>, SocketSessionData>;
type TypedSocket = Socket<ClientToServerEvents, ServerToClientEvents, Record<string, never>, SocketSessionData>;

function toAckError(err: unknown): AckResponse<never> {
  if (err instanceof RoomError) {
    return { ok: false, error: { code: err.code, message: err.message } };
  }
  return {
    ok: false,
    error: { code: 'INTERNAL_ERROR', message: 'An unexpected server error occurred.' },
  };
}

function safeAck<T>(ack: ((res: AckResponse<T>) => void) | undefined, res: AckResponse<T>): void {
  if (typeof ack === 'function') {
    ack(res);
  }
}

export function registerSocketHandlers(
  io: TypedServer,
  config: ServerConfig,
  iceService = new IceServerService(config),
): { roomManager: RoomManager; stopSyncBroadcast: () => void } {
  const generalLimiter = new TokenBucketRateLimiter(80, 25);
  const chatLimiter = new TokenBucketRateLimiter(12, 3);
  const roomCreationLimiter = new TokenBucketRateLimiter(10, 0.5);
  const iceRefreshLimiter = new TokenBucketRateLimiter(6, 0.25);

  const roomManager = new RoomManager(config, {
    onParticipantLeft: (roomId, participantId, reason) => {
      io.to(roomId).emit('room:participant-left', { participantId, reason });
    },
    onHostChanged: (roomId, hostParticipantId) => {
      io.to(roomId).emit('room:host-changed', { hostParticipantId });
    },
    onPlaybackStateChanged: (roomId, playbackState) => {
      io.to(roomId).emit('playback:state', { playbackState });
    },
    onScheduledPlayback: (roomId, scheduledAction) => {
      io.to(roomId).emit('playback:scheduled-action', { scheduledAction });
    },
    onRoomSnapshot: (roomId, snapshot) => {
      io.to(roomId).emit('room:snapshot', { snapshot });
    },
    onRoomExpired: (roomId, reason) => {
      io.to(roomId).emit('room:expired', { roomId, reason });
    },
    onStreamStopped: (roomId, mediaGeneration, reason) => {
      io.to(roomId).emit('media:stream-stop', { mediaGeneration, reason });
    },
    onChatMessage: (roomId, message) => {
      io.to(roomId).emit('chat:message', { message });
    },
  });

  roomManager.startCleanupLoop();

  const syncBroadcastTimer = setInterval(() => {
    for (const room of roomManager.getActivePlayingRooms()) {
      io.to(room.roomId).emit('playback:state', {
        playbackState: { ...room.playbackState },
      });
    }
  }, config.SYNC_BROADCAST_INTERVAL_MS);
  syncBroadcastTimer.unref?.();

  io.on('connection', (socket: TypedSocket) => {
    const clientKey = socket.handshake.address || socket.id;

    const requireAuth = (): { roomId: string; participantId: string } => {
      const { roomId, participantId } = socket.data;
      if (!roomId || !participantId) {
        throw new RoomError('UNAUTHENTICATED', 'You must join or create a room first.');
      }
      return { roomId, participantId };
    };

    const enforceRate = (limiter: TokenBucketRateLimiter, key: string): void => {
      if (!limiter.consume(key)) {
        throw new RoomError('RATE_LIMITED', 'Too many requests. Please slow down briefly.');
      }
    };

    socket.on('room:create', async (rawPayload, ack) => {
      try {
        enforceRate(roomCreationLimiter, clientKey);
        const parsed = createRoomSchema.safeParse(rawPayload);
        if (!parsed.success) {
          safeAck(ack, {
            ok: false,
            error: {
              code: 'VALIDATION_ERROR',
              message: parsed.error.issues[0]?.message ?? 'Invalid room creation payload.',
            },
          });
          return;
        }

        // Leave any prior room on this socket cleanly
        if (socket.data.roomId && socket.data.participantId) {
          socket.leave(socket.data.roomId);
          roomManager.leaveRoom(socket.data.roomId, socket.data.participantId);
        }

        const { room, participant } = roomManager.createRoom({
          ...parsed.data,
          socketId: socket.id,
        });

        socket.data.roomId = room.roomId;
        socket.data.participantId = participant.id;
        socket.join(room.roomId);

        const iceConfig = await iceService.getIceConfiguration(participant.id);

        logger.info('Room created', {
          roomId: room.roomId,
          participantId: participant.id,
          turnProvider: iceConfig.turnProvider,
        });

        safeAck(ack, {
          ok: true,
          data: {
            roomId: room.roomId,
            participantId: participant.id,
            sessionToken: participant.sessionToken,
            inviteToken: room.inviteToken,
            iceServers: iceConfig.iceServers,
            turnConfigured: iceConfig.turnConfigured,
            turnProvider: iceConfig.turnProvider,
            iceWarning: iceConfig.iceWarning,
            snapshot: roomManager.toSnapshot(room, true),
          },
        });
      } catch (err) {
        safeAck(ack, toAckError(err));
      }
    });

    socket.on('room:join', async (rawPayload, ack) => {
      try {
        enforceRate(roomCreationLimiter, clientKey);
        const parsed = joinRoomSchema.safeParse(rawPayload);
        if (!parsed.success) {
          safeAck(ack, {
            ok: false,
            error: {
              code: 'VALIDATION_ERROR',
              message: parsed.error.issues[0]?.message ?? 'Invalid join payload.',
            },
          });
          return;
        }

        if (socket.data.roomId && socket.data.participantId) {
          socket.leave(socket.data.roomId);
          roomManager.leaveRoom(socket.data.roomId, socket.data.participantId);
        }

        const { room, participant } = roomManager.joinRoom({
          ...parsed.data,
          socketId: socket.id,
        });

        socket.data.roomId = room.roomId;
        socket.data.participantId = participant.id;
        socket.join(room.roomId);

        socket.to(room.roomId).emit('room:participant-joined', {
          participant: roomManager.toPublicParticipant(participant),
        });
        io.to(room.roomId).emit('room:snapshot', {
          snapshot: roomManager.toSnapshot(room, false),
        });

        const iceConfig = await iceService.getIceConfiguration(participant.id);

        logger.info('Participant joined', {
          roomId: room.roomId,
          participantId: participant.id,
          turnProvider: iceConfig.turnProvider,
        });

        safeAck(ack, {
          ok: true,
          data: {
            roomId: room.roomId,
            participantId: participant.id,
            sessionToken: participant.sessionToken,
            iceServers: iceConfig.iceServers,
            turnConfigured: iceConfig.turnConfigured,
            turnProvider: iceConfig.turnProvider,
            iceWarning: iceConfig.iceWarning,
            snapshot: roomManager.toSnapshot(room, false),
          },
        });
      } catch (err) {
        safeAck(ack, toAckError(err));
      }
    });

    socket.on('room:resume', async (rawPayload, ack) => {
      try {
        enforceRate(generalLimiter, socket.id);
        const parsed = resumeRoomSchema.safeParse(rawPayload);
        if (!parsed.success) {
          safeAck(ack, {
            ok: false,
            error: { code: 'VALIDATION_ERROR', message: 'Invalid resume credentials.' },
          });
          return;
        }

        const { room, participant, replacedSocketId } = roomManager.resumeSession({
          ...parsed.data,
          socketId: socket.id,
        });

        if (replacedSocketId) {
          const oldSocket = io.sockets.sockets.get(replacedSocketId);
          if (oldSocket) {
            oldSocket.data.roomId = undefined;
            oldSocket.data.participantId = undefined;
            oldSocket.leave(room.roomId);
            oldSocket.disconnect(true);
          }
        }

        socket.data.roomId = room.roomId;
        socket.data.participantId = participant.id;
        socket.join(room.roomId);

        io.to(room.roomId).emit('room:snapshot', {
          snapshot: roomManager.toSnapshot(room, false),
        });

        const iceConfig = await iceService.getIceConfiguration(participant.id);
        const isHost = participant.id === room.hostParticipantId;
        safeAck(ack, {
          ok: true,
          data: {
            roomId: room.roomId,
            participantId: participant.id,
            sessionToken: participant.sessionToken,
            inviteToken: isHost ? room.inviteToken : undefined,
            iceServers: iceConfig.iceServers,
            turnConfigured: iceConfig.turnConfigured,
            turnProvider: iceConfig.turnProvider,
            iceWarning: iceConfig.iceWarning,
            snapshot: roomManager.toSnapshot(room, isHost),
          },
        });
      } catch (err) {
        safeAck(ack, toAckError(err));
      }
    });

    socket.on('room:leave', (ack) => {
      try {
        const { roomId, participantId } = requireAuth();
        socket.leave(roomId);
        socket.data.roomId = undefined;
        socket.data.participantId = undefined;
        roomManager.leaveRoom(roomId, participantId);
        safeAck(ack, { ok: true, data: undefined });
      } catch (err) {
        safeAck(ack, toAckError(err));
      }
    });

    socket.on('room:permissions', (rawPayload, ack) => {
      try {
        enforceRate(generalLimiter, socket.id);
        const { roomId, participantId } = requireAuth();
        const parsed = updatePermissionsSchema.safeParse(rawPayload);
        if (!parsed.success) {
          safeAck(ack, {
            ok: false,
            error: { code: 'VALIDATION_ERROR', message: 'Invalid permissions update.' },
          });
          return;
        }
        const permissions = roomManager.updatePermissions(roomId, participantId, parsed.data);
        io.to(roomId).emit('room:permissions', { permissions });
        safeAck(ack, { ok: true, data: permissions });
      } catch (err) {
        safeAck(ack, toAckError(err));
      }
    });

    socket.on('room:transfer-host', (rawPayload, ack) => {
      try {
        enforceRate(generalLimiter, socket.id);
        const { roomId, participantId } = requireAuth();
        const parsed = transferHostSchema.safeParse(rawPayload);
        if (!parsed.success) {
          safeAck(ack, {
            ok: false,
            error: { code: 'VALIDATION_ERROR', message: 'Invalid host transfer payload.' },
          });
          return;
        }
        const newHostId = roomManager.transferHost(
          roomId,
          participantId,
          parsed.data.targetParticipantId,
        );
        const room = roomManager.requireRoom(roomId);
        io.to(roomId).emit('room:host-changed', { hostParticipantId: newHostId });
        io.to(roomId).emit('room:snapshot', {
          snapshot: roomManager.toSnapshot(room, false),
        });
        safeAck(ack, { ok: true, data: { hostParticipantId: newHostId } });
      } catch (err) {
        safeAck(ack, toAckError(err));
      }
    });

    socket.on('room:regenerate-invite', (ack) => {
      try {
        enforceRate(generalLimiter, socket.id);
        const { roomId, participantId } = requireAuth();
        const inviteToken = roomManager.regenerateInvite(roomId, participantId);
        safeAck(ack, { ok: true, data: { inviteToken } });
      } catch (err) {
        safeAck(ack, toAckError(err));
      }
    });

    socket.on('media:mode-change', (rawPayload, ack) => {
      try {
        enforceRate(generalLimiter, socket.id);
        const { roomId, participantId } = requireAuth();
        const parsed = modeChangeSchema.safeParse(rawPayload);
        if (!parsed.success) {
          safeAck(ack, {
            ok: false,
            error: { code: 'VALIDATION_ERROR', message: 'Invalid viewing mode.' },
          });
          return;
        }
        const result = roomManager.changeViewingMode(roomId, participantId, parsed.data.mode);
        const room = roomManager.requireRoom(roomId);
        io.to(roomId).emit('media:mode-change', result);
        io.to(roomId).emit('room:snapshot', {
          snapshot: roomManager.toSnapshot(room, false),
        });
        safeAck(ack, {
          ok: true,
          data: {
            viewingMode: result.viewingMode,
            mediaGeneration: result.mediaGeneration,
          },
        });
      } catch (err) {
        safeAck(ack, toAckError(err));
      }
    });

    socket.on('media:source-change', (rawPayload, ack) => {
      try {
        enforceRate(generalLimiter, socket.id);
        const { roomId, participantId } = requireAuth();
        const parsed = sourceChangeSchema.safeParse(rawPayload);
        if (!parsed.success) {
          safeAck(ack, {
            ok: false,
            error: { code: 'VALIDATION_ERROR', message: 'Invalid media source payload.' },
          });
          return;
        }
        const mediaGeneration = roomManager.changeMediaSource(
          roomId,
          participantId,
          parsed.data.mediaId,
          parsed.data.title,
        );
        const room = roomManager.requireRoom(roomId);
        io.to(roomId).emit('room:snapshot', {
          snapshot: roomManager.toSnapshot(room, false),
        });
        safeAck(ack, { ok: true, data: { mediaGeneration } });
      } catch (err) {
        safeAck(ack, toAckError(err));
      }
    });

    socket.on('media:file-metadata', (rawPayload, ack) => {
      try {
        enforceRate(generalLimiter, socket.id);
        const { roomId, participantId } = requireAuth();
        const parsed = fileMetadataSchema.safeParse(rawPayload);
        if (!parsed.success) {
          safeAck(ack, {
            ok: false,
            error: { code: 'VALIDATION_ERROR', message: 'Invalid file metadata payload.' },
          });
          return;
        }
        roomManager.submitFileMetadata(
          roomId,
          participantId,
          parsed.data.mediaGeneration,
          parsed.data.metadata,
        );
        const room = roomManager.requireRoom(roomId);
        io.to(roomId).emit('room:snapshot', {
          snapshot: roomManager.toSnapshot(room, false),
        });
        safeAck(ack, { ok: true, data: undefined });
      } catch (err) {
        safeAck(ack, toAckError(err));
      }
    });

    socket.on('media:file-verification', (rawPayload, ack) => {
      try {
        enforceRate(generalLimiter, socket.id);
        const { roomId, participantId } = requireAuth();
        const parsed = fileVerificationUpdateSchema.safeParse(rawPayload);
        if (!parsed.success) {
          safeAck(ack, {
            ok: false,
            error: { code: 'VALIDATION_ERROR', message: 'Invalid verification update.' },
          });
          return;
        }
        roomManager.submitFileVerification(roomId, participantId, parsed.data);
        const room = roomManager.requireRoom(roomId);
        io.to(roomId).emit('room:snapshot', {
          snapshot: roomManager.toSnapshot(room, false),
        });
        safeAck(ack, { ok: true, data: undefined });
      } catch (err) {
        safeAck(ack, toAckError(err));
      }
    });

    socket.on('media:readiness', (rawPayload, ack) => {
      try {
        enforceRate(generalLimiter, socket.id);
        const { roomId, participantId } = requireAuth();
        const parsed = readinessUpdateSchema.safeParse(rawPayload);
        if (!parsed.success) {
          safeAck(ack, {
            ok: false,
            error: { code: 'VALIDATION_ERROR', message: 'Invalid readiness update.' },
          });
          return;
        }
        roomManager.updateReadiness(
          roomId,
          participantId,
          parsed.data.mediaGeneration,
          parsed.data.readiness,
          parsed.data.errorMessage,
        );
        const room = roomManager.requireRoom(roomId);
        io.to(roomId).emit('room:snapshot', {
          snapshot: roomManager.toSnapshot(room, false),
        });
        safeAck(ack, { ok: true, data: undefined });
      } catch (err) {
        safeAck(ack, toAckError(err));
      }
    });

    socket.on('media:buffering', (rawPayload, ack) => {
      try {
        enforceRate(generalLimiter, socket.id);
        const { roomId, participantId } = requireAuth();
        const parsed = bufferingUpdateSchema.safeParse(rawPayload);
        if (!parsed.success) {
          safeAck(ack, {
            ok: false,
            error: { code: 'VALIDATION_ERROR', message: 'Invalid buffering payload.' },
          });
          return;
        }
        const outcome = roomManager.handleBuffering(
          roomId,
          participantId,
          parsed.data.mediaGeneration,
          parsed.data.isBuffering,
        );
        const room = roomManager.requireRoom(roomId);
        if (outcome.playbackState) {
          io.to(roomId).emit('playback:state', { playbackState: outcome.playbackState });
        }
        if (outcome.scheduledAction) {
          io.to(roomId).emit('playback:scheduled-action', {
            scheduledAction: outcome.scheduledAction,
          });
        }
        io.to(roomId).emit('room:snapshot', {
          snapshot: roomManager.toSnapshot(room, false),
        });
        safeAck(ack, { ok: true, data: undefined });
      } catch (err) {
        safeAck(ack, toAckError(err));
      }
    });

    socket.on('media:confirm-mismatch', (rawPayload, ack) => {
      try {
        enforceRate(generalLimiter, socket.id);
        const { roomId, participantId } = requireAuth();
        const parsed = confirmMismatchSchema.safeParse(rawPayload);
        if (!parsed.success) {
          safeAck(ack, {
            ok: false,
            error: { code: 'VALIDATION_ERROR', message: 'Invalid confirmation payload.' },
          });
          return;
        }
        roomManager.confirmMismatch(roomId, participantId, parsed.data.mediaGeneration);
        const room = roomManager.requireRoom(roomId);
        io.to(roomId).emit('room:snapshot', {
          snapshot: roomManager.toSnapshot(room, false),
        });
        safeAck(ack, { ok: true, data: undefined });
      } catch (err) {
        safeAck(ack, toAckError(err));
      }
    });

    socket.on('media:stream-start', (rawPayload, ack) => {
      try {
        enforceRate(generalLimiter, socket.id);
        const { roomId, participantId } = requireAuth();
        const parsed = streamStartSchema.safeParse(rawPayload);
        if (!parsed.success) {
          safeAck(ack, {
            ok: false,
            error: { code: 'VALIDATION_ERROR', message: 'Invalid stream start payload.' },
          });
          return;
        }
        const activeStream = roomManager.startStream(roomId, participantId, parsed.data);
        const room = roomManager.requireRoom(roomId);
        io.to(roomId).emit('media:stream-start', { activeStream });
        io.to(roomId).emit('room:snapshot', {
          snapshot: roomManager.toSnapshot(room, false),
        });
        safeAck(ack, { ok: true, data: { activeStream } });
      } catch (err) {
        safeAck(ack, toAckError(err));
      }
    });

    socket.on('media:stream-stop', (rawPayload, ack) => {
      try {
        enforceRate(generalLimiter, socket.id);
        const { roomId, participantId } = requireAuth();
        const parsed = streamStopSchema.safeParse(rawPayload);
        if (!parsed.success) {
          safeAck(ack, {
            ok: false,
            error: { code: 'VALIDATION_ERROR', message: 'Invalid stream stop payload.' },
          });
          return;
        }
        roomManager.stopStream(roomId, participantId, parsed.data.mediaGeneration);
        const room = roomManager.requireRoom(roomId);
        io.to(roomId).emit('media:stream-stop', {
          mediaGeneration: room.mediaGeneration,
          reason: parsed.data.reason,
        });
        io.to(roomId).emit('room:snapshot', {
          snapshot: roomManager.toSnapshot(room, false),
        });
        safeAck(ack, { ok: true, data: undefined });
      } catch (err) {
        safeAck(ack, toAckError(err));
      }
    });

    socket.on('playback:command', (rawPayload, ack) => {
      try {
        enforceRate(generalLimiter, socket.id);
        const { roomId, participantId } = requireAuth();
        const parsed = playbackCommandSchema.safeParse(rawPayload);
        if (!parsed.success) {
          safeAck(ack, {
            ok: false,
            error: { code: 'VALIDATION_ERROR', message: 'Invalid playback command.' },
          });
          return;
        }

        const result = roomManager.handlePlaybackCommand(roomId, participantId, parsed.data);
        if (!result.duplicate) {
          io.to(roomId).emit('playback:state', { playbackState: result.playbackState });
          if (result.scheduledAction) {
            io.to(roomId).emit('playback:scheduled-action', {
              scheduledAction: result.scheduledAction,
            });
          }
        }
        safeAck(ack, { ok: true, data: { playbackState: result.playbackState } });
      } catch (err) {
        safeAck(ack, toAckError(err));
      }
    });

    socket.on('playback:request-change', (rawPayload, ack) => {
      try {
        enforceRate(generalLimiter, socket.id);
        const { roomId, participantId } = requireAuth();
        const parsed = playbackChangeRequestSchema.safeParse(rawPayload);
        if (!parsed.success) {
          safeAck(ack, {
            ok: false,
            error: { code: 'VALIDATION_ERROR', message: 'Invalid playback request.' },
          });
          return;
        }
        const room = roomManager.requireParticipant(roomId, participantId);
        const requester = room.participants.get(participantId)!;
        const host = room.participants.get(room.hostParticipantId);
        if (host?.socketId) {
          io.to(host.socketId).emit('playback:guest-request', {
            participantId,
            displayName: requester.displayName,
            action: parsed.data.action,
            position: parsed.data.position,
          });
        }
        safeAck(ack, { ok: true, data: undefined });
      } catch (err) {
        safeAck(ack, toAckError(err));
      }
    });

    socket.on('playback:sync-request', (rawPayload, ack) => {
      const serverReceiveTime = Date.now();
      const parsed = syncPingSchema.safeParse(rawPayload);
      if (!parsed.success) return;
      if (typeof ack === 'function') {
        ack({
          requestId: parsed.data.requestId,
          clientSendTime: parsed.data.clientSendTime,
          serverReceiveTime,
          serverSendTime: Date.now(),
        });
      }
    });

    socket.on('rtc:description', (rawPayload, ack) => {
      try {
        enforceRate(generalLimiter, socket.id);
        const { roomId, participantId } = requireAuth();
        const parsed = webrtcDescriptionSchema.safeParse(rawPayload);
        if (!parsed.success) {
          safeAck(ack, {
            ok: false,
            error: { code: 'VALIDATION_ERROR', message: 'Invalid SDP description payload.' },
          });
          return;
        }
        if (parsed.data.roomId !== roomId) {
          throw new RoomError('FORBIDDEN', 'Room mismatch in signaling payload.');
        }
        const room = roomManager.requireParticipant(roomId, participantId);
        const target = room.participants.get(parsed.data.targetParticipantId);
        if (!target || target.id === participantId || !target.socketId) {
          throw new RoomError('TARGET_UNAVAILABLE', 'Target peer is not currently connected.');
        }
        io.to(target.socketId).emit('rtc:description', {
          ...parsed.data,
          fromParticipantId: participantId,
        });
        safeAck(ack, { ok: true, data: undefined });
      } catch (err) {
        safeAck(ack, toAckError(err));
      }
    });

    socket.on('rtc:ice-candidate', (rawPayload, ack) => {
      try {
        enforceRate(generalLimiter, socket.id);
        const { roomId, participantId } = requireAuth();
        const parsed = webrtcIceCandidateSchema.safeParse(rawPayload);
        if (!parsed.success) {
          safeAck(ack, {
            ok: false,
            error: { code: 'VALIDATION_ERROR', message: 'Invalid ICE candidate payload.' },
          });
          return;
        }
        if (parsed.data.roomId !== roomId) {
          throw new RoomError('FORBIDDEN', 'Room mismatch in ICE candidate.');
        }
        const room = roomManager.requireParticipant(roomId, participantId);
        const target = room.participants.get(parsed.data.targetParticipantId);
        if (!target || target.id === participantId || !target.socketId) {
          safeAck(ack, { ok: true, data: undefined });
          return;
        }
        io.to(target.socketId).emit('rtc:ice-candidate', {
          ...parsed.data,
          fromParticipantId: participantId,
        });
        safeAck(ack, { ok: true, data: undefined });
      } catch (err) {
        safeAck(ack, toAckError(err));
      }
    });

    socket.on('rtc:restart', (rawPayload, ack) => {
      try {
        enforceRate(generalLimiter, socket.id);
        const { roomId, participantId } = requireAuth();
        const parsed = webrtcControlSchema.safeParse(rawPayload);
        if (!parsed.success || parsed.data.roomId !== roomId) {
          safeAck(ack, {
            ok: false,
            error: { code: 'VALIDATION_ERROR', message: 'Invalid RTC restart payload.' },
          });
          return;
        }
        const room = roomManager.requireParticipant(roomId, participantId);
        const target = room.participants.get(parsed.data.targetParticipantId);
        if (target?.socketId && target.id !== participantId) {
          io.to(target.socketId).emit('rtc:restart', {
            ...parsed.data,
            fromParticipantId: participantId,
          });
        }
        safeAck(ack, { ok: true, data: undefined });
      } catch (err) {
        safeAck(ack, toAckError(err));
      }
    });

    socket.on('rtc:close', (rawPayload, ack) => {
      try {
        enforceRate(generalLimiter, socket.id);
        const { roomId, participantId } = requireAuth();
        const parsed = webrtcControlSchema.safeParse(rawPayload);
        if (!parsed.success || parsed.data.roomId !== roomId) {
          safeAck(ack, {
            ok: false,
            error: { code: 'VALIDATION_ERROR', message: 'Invalid RTC close payload.' },
          });
          return;
        }
        const room = roomManager.requireParticipant(roomId, participantId);
        const target = room.participants.get(parsed.data.targetParticipantId);
        if (target?.socketId && target.id !== participantId) {
          io.to(target.socketId).emit('rtc:close', {
            ...parsed.data,
            fromParticipantId: participantId,
          });
        }
        safeAck(ack, { ok: true, data: undefined });
      } catch (err) {
        safeAck(ack, toAckError(err));
      }
    });

    socket.on('rtc:refresh-ice', async (ack) => {
      try {
        enforceRate(iceRefreshLimiter, socket.id);
        const { roomId, participantId } = requireAuth();
        roomManager.requireParticipant(roomId, participantId);
        const iceConfig = await iceService.getIceConfiguration(participantId);
        safeAck(ack, { ok: true, data: iceConfig });
      } catch (err) {
        safeAck(ack, toAckError(err));
      }
    });

    socket.on('participant:media-state', (rawPayload, ack) => {
      try {
        enforceRate(generalLimiter, socket.id);
        const { roomId, participantId } = requireAuth();
        const parsed = participantMediaStateSchema.safeParse(rawPayload);
        if (!parsed.success) {
          safeAck(ack, {
            ok: false,
            error: { code: 'VALIDATION_ERROR', message: 'Invalid media state payload.' },
          });
          return;
        }
        const mediaState = roomManager.updateParticipantMediaState(
          roomId,
          participantId,
          parsed.data,
        );
        socket.to(roomId).emit('participant:media-state', {
          participantId,
          mediaState,
        });
        safeAck(ack, { ok: true, data: undefined });
      } catch (err) {
        safeAck(ack, toAckError(err));
      }
    });

    socket.on('chat:send', (rawPayload, ack) => {
      try {
        enforceRate(chatLimiter, socket.id);
        const { roomId, participantId } = requireAuth();
        const parsed = chatSendSchema.safeParse(rawPayload);
        if (!parsed.success) {
          safeAck(ack, {
            ok: false,
            error: {
              code: 'VALIDATION_ERROR',
              message: parsed.error.issues[0]?.message ?? 'Invalid chat message.',
            },
          });
          return;
        }
        const message = roomManager.addChatMessage(roomId, participantId, parsed.data.text);
        io.to(roomId).emit('chat:message', { message });
        safeAck(ack, { ok: true, data: { message } });
      } catch (err) {
        safeAck(ack, toAckError(err));
      }
    });

    socket.on('reaction:send', (rawPayload, ack) => {
      try {
        enforceRate(chatLimiter, socket.id);
        const { roomId, participantId } = requireAuth();
        const parsed = reactionSendSchema.safeParse(rawPayload);
        if (!parsed.success) {
          safeAck(ack, {
            ok: false,
            error: { code: 'VALIDATION_ERROR', message: 'Invalid reaction.' },
          });
          return;
        }
        const room = roomManager.requireParticipant(roomId, participantId);
        const sender = room.participants.get(participantId)!;
        io.to(roomId).emit('reaction:send', {
          reaction: {
            id: generateId(6),
            participantId,
            displayName: sender.displayName,
            emoji: parsed.data.emoji,
            timestamp: Date.now(),
          },
        });
        safeAck(ack, { ok: true, data: undefined });
      } catch (err) {
        safeAck(ack, toAckError(err));
      }
    });

    socket.on('disconnect', () => {
      generalLimiter.clearKey(socket.id);
      chatLimiter.clearKey(socket.id);
      iceRefreshLimiter.clearKey(socket.id);
      const { roomId, participantId } = socket.data;
      if (roomId && participantId) {
        roomManager.handleDisconnect(roomId, participantId, socket.id);
      }
    });
  });

  return {
    roomManager,
    stopSyncBroadcast: () => {
      clearInterval(syncBroadcastTimer);
      roomManager.stopCleanupLoop();
    },
  };
}
