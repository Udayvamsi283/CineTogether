import {
  ROOM_LIMITS,
  SYNC_DEFAULTS,
  type ActiveStreamInfo,
  type ChatMessage,
  type FileVerificationInfo,
  type LocalMediaMetadata,
  type ParticipantMediaState,
  type ParticipantPublic,
  type ParticipantRole,
  type PlaybackState,
  type ReadinessState,
  type RoomPermissions,
  type RoomSnapshot,
  type ScheduledPlaybackAction,
  type StreamingQualityPreset,
  type ViewingMode,
} from '@cinetogether/shared';
import type { ServerConfig } from '../config/env.js';
import {
  generateId,
  generateInviteToken,
  generateSessionToken,
  hashSecret,
  timingSafeEqualString,
  verifySecret,
} from '../utils/crypto.js';

export class RoomError extends Error {
  constructor(
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'RoomError';
  }
}

export interface InternalParticipant {
  id: string;
  displayName: string;
  role: ParticipantRole;
  sessionToken: string;
  socketId: string | null;
  connected: boolean;
  joinedAt: number;
  lastSeenAt: number;
  readiness: ReadinessState;
  readinessError?: string;
  mediaState: ParticipantMediaState;
  fileMetadata: LocalMediaMetadata | null;
  fileVerification: FileVerificationInfo | null;
  disconnectTimer: NodeJS.Timeout | null;
}

export interface InternalRoom {
  roomId: string;
  roomName: string;
  inviteToken: string;
  passwordHash: string | null;
  maxParticipants: number;
  createdAt: number;
  lastActivityAt: number;
  expiresAt: number;
  viewingMode: ViewingMode;
  mediaGeneration: number;
  mediaTitle: string | null;
  mismatchConfirmedByHost: boolean;
  hostParticipantId: string;
  permissions: RoomPermissions;
  playbackState: PlaybackState;
  activeStream: ActiveStreamInfo | null;
  participants: Map<string, InternalParticipant>;
  chatHistory: ChatMessage[];
  recentCommandIds: string[];
  autoPausedForBuffering: boolean;
  bufferingParticipantIds: Set<string>;
  lastAutoResumeAt: number;
}

export function computeProjectedPosition(state: PlaybackState, serverNowMs: number): number {
  if (!state.isPlaying) {
    return Math.max(0, state.position);
  }
  const elapsedSec = Math.max(0, (serverNowMs - state.updatedAt) / 1000);
  return Math.max(0, state.position + elapsedSec * state.playbackRate);
}

export interface RoomManagerCallbacks {
  onParticipantLeft?: (
    roomId: string,
    participantId: string,
    reason: 'left' | 'disconnected' | 'expired',
  ) => void;
  onHostChanged?: (roomId: string, hostParticipantId: string) => void;
  onPlaybackStateChanged?: (roomId: string, playbackState: PlaybackState) => void;
  onScheduledPlayback?: (roomId: string, action: ScheduledPlaybackAction) => void;
  onRoomSnapshot?: (roomId: string, snapshot: RoomSnapshot) => void;
  onRoomExpired?: (roomId: string, reason: string) => void;
  onStreamStopped?: (roomId: string, mediaGeneration: number, reason?: string) => void;
  onChatMessage?: (roomId: string, message: ChatMessage) => void;
}

export class RoomManager {
  private readonly rooms = new Map<string, InternalRoom>();
  private readonly inviteIndex = new Map<string, string>();
  private cleanupTimer: NodeJS.Timeout | null = null;

  constructor(
    private readonly config: ServerConfig,
    private readonly callbacks: RoomManagerCallbacks = {},
  ) {}

  startCleanupLoop(): void {
    if (this.cleanupTimer) return;
    this.cleanupTimer = setInterval(() => {
      this.cleanupExpiredRooms();
    }, this.config.CLEANUP_INTERVAL_MS);
    this.cleanupTimer.unref?.();
  }

  stopCleanupLoop(): void {
    if (this.cleanupTimer) {
      clearInterval(this.cleanupTimer);
      this.cleanupTimer = null;
    }
    for (const room of this.rooms.values()) {
      for (const participant of room.participants.values()) {
        if (participant.disconnectTimer) {
          clearTimeout(participant.disconnectTimer);
          participant.disconnectTimer = null;
        }
      }
    }
  }

  getRoomCount(): number {
    return this.rooms.size;
  }

  getRoom(roomId: string): InternalRoom | undefined {
    return this.rooms.get(roomId);
  }

  getActivePlayingRooms(): InternalRoom[] {
    const active: InternalRoom[] = [];
    for (const room of this.rooms.values()) {
      if (room.playbackState.isPlaying && room.viewingMode === 'synchronized_local') {
        active.push(room);
      }
    }
    return active;
  }

  createRoom(params: {
    displayName: string;
    roomName?: string;
    password?: string;
    maxParticipants?: number;
    socketId: string;
  }): {
    room: InternalRoom;
    participant: InternalParticipant;
  } {
    this.cleanupExpiredRooms();

    if (this.rooms.size >= this.config.MAX_ROOMS) {
      throw new RoomError('SERVER_CAPACITY', 'Maximum active room capacity reached. Try again later.');
    }

    const now = Date.now();
    const roomId = generateId(9);
    const inviteToken = generateInviteToken();
    const participantId = generateId(10);
    const sessionToken = generateSessionToken();

    const host: InternalParticipant = {
      id: participantId,
      displayName: params.displayName.trim(),
      role: 'host',
      sessionToken,
      socketId: params.socketId,
      connected: true,
      joinedAt: now,
      lastSeenAt: now,
      readiness: 'waiting_for_file',
      mediaState: {
        cameraEnabled: false,
        micEnabled: false,
        isSpeaking: false,
      },
      fileMetadata: null,
      fileVerification: null,
      disconnectTimer: null,
    };

    const room: InternalRoom = {
      roomId,
      roomName: params.roomName?.trim() || `${host.displayName}'s Theatre`,
      inviteToken,
      passwordHash: params.password ? hashSecret(params.password) : null,
      maxParticipants: params.maxParticipants ?? this.config.DEFAULT_ROOM_CAPACITY,
      createdAt: now,
      lastActivityAt: now,
      expiresAt: now + this.config.ROOM_MAX_LIFETIME_MS,
      viewingMode: 'synchronized_local',
      mediaGeneration: 1,
      mediaTitle: null,
      mismatchConfirmedByHost: false,
      hostParticipantId: participantId,
      permissions: {
        sharedPlaybackControls: false,
        pauseTogetherOnBuffering: SYNC_DEFAULTS.PAUSE_TOGETHER_ON_BUFFERING_DEFAULT,
      },
      playbackState: {
        mediaId: 'none',
        mediaGeneration: 1,
        isPlaying: false,
        position: 0,
        playbackRate: 1,
        updatedAt: now,
        revision: 1,
      },
      activeStream: null,
      participants: new Map([[participantId, host]]),
      chatHistory: [],
      recentCommandIds: [],
      autoPausedForBuffering: false,
      bufferingParticipantIds: new Set(),
      lastAutoResumeAt: 0,
    };

    this.appendSystemMessage(room, `${host.displayName} created the watch party.`);
    this.rooms.set(roomId, room);
    this.inviteIndex.set(inviteToken, roomId);

    return { room, participant: host };
  }

  joinRoom(params: {
    inviteToken: string;
    displayName: string;
    password?: string;
    socketId: string;
  }): {
    room: InternalRoom;
    participant: InternalParticipant;
  } {
    const roomId = this.inviteIndex.get(params.inviteToken);
    if (!roomId) {
      throw new RoomError('INVALID_INVITE', 'Invalid or expired room invitation.');
    }

    const room = this.rooms.get(roomId);
    if (!room) {
      this.inviteIndex.delete(params.inviteToken);
      throw new RoomError('ROOM_NOT_FOUND', 'This watch party no longer exists.');
    }

    const now = Date.now();
    if (now >= room.expiresAt) {
      this.expireRoom(room, 'This room has expired.');
      throw new RoomError('ROOM_EXPIRED', 'This watch party has expired.');
    }

    if (room.passwordHash) {
      if (!params.password || !verifySecret(params.password, room.passwordHash)) {
        throw new RoomError('INVALID_PASSWORD', 'Incorrect room password.');
      }
    }

    if (room.participants.size >= room.maxParticipants) {
      throw new RoomError(
        'ROOM_FULL',
        `This room is already at maximum capacity (${room.maxParticipants} participants).`,
      );
    }

    const participantId = generateId(10);
    const sessionToken = generateSessionToken();
    const initialReadiness: ReadinessState =
      room.viewingMode === 'synchronized_local' ? 'waiting_for_file' : 'ready';

    const guest: InternalParticipant = {
      id: participantId,
      displayName: params.displayName.trim(),
      role: 'guest',
      sessionToken,
      socketId: params.socketId,
      connected: true,
      joinedAt: now,
      lastSeenAt: now,
      readiness: initialReadiness,
      mediaState: {
        cameraEnabled: false,
        micEnabled: false,
        isSpeaking: false,
      },
      fileMetadata: null,
      fileVerification: null,
      disconnectTimer: null,
    };

    room.participants.set(participantId, guest);
    room.lastActivityAt = now;
    const msg = this.appendSystemMessage(room, `${guest.displayName} joined the room.`);
    this.callbacks.onChatMessage?.(room.roomId, msg);

    return { room, participant: guest };
  }

  resumeSession(params: {
    roomId: string;
    participantId: string;
    sessionToken: string;
    socketId: string;
  }): {
    room: InternalRoom;
    participant: InternalParticipant;
    replacedSocketId: string | null;
  } {
    const room = this.rooms.get(params.roomId);
    if (!room) {
      throw new RoomError('ROOM_NOT_FOUND', 'This room is no longer active.');
    }

    const now = Date.now();
    if (now >= room.expiresAt) {
      this.expireRoom(room, 'This room has expired.');
      throw new RoomError('ROOM_EXPIRED', 'This watch party has expired.');
    }

    const participant = room.participants.get(params.participantId);
    if (!participant) {
      throw new RoomError('SESSION_NOT_FOUND', 'Your session expired or you are no longer in this room.');
    }

    if (!timingSafeEqualString(participant.sessionToken, params.sessionToken)) {
      throw new RoomError('UNAUTHORIZED', 'Invalid session credentials.');
    }

    if (participant.disconnectTimer) {
      clearTimeout(participant.disconnectTimer);
      participant.disconnectTimer = null;
    }

    const replacedSocketId =
      participant.socketId && participant.socketId !== params.socketId
        ? participant.socketId
        : null;

    participant.socketId = params.socketId;
    participant.connected = true;
    participant.lastSeenAt = now;
    if (participant.readiness === 'disconnected') {
      participant.readiness =
        room.viewingMode === 'synchronized_local' ? 'waiting_for_file' : 'ready';
    }
    room.lastActivityAt = now;

    return { room, participant, replacedSocketId };
  }

  handleDisconnect(roomId: string, participantId: string, socketId: string): void {
    const room = this.rooms.get(roomId);
    if (!room) return;
    const participant = room.participants.get(participantId);
    if (!participant) return;

    // Ignore disconnect from a superseded socket
    if (participant.socketId !== socketId) return;

    const now = Date.now();
    participant.connected = false;
    participant.socketId = null;
    participant.lastSeenAt = now;
    participant.readiness = 'disconnected';
    participant.mediaState.isSpeaking = false;

    if (
      room.viewingMode === 'synchronized_local' &&
      room.playbackState.isPlaying &&
      room.permissions.pauseTogetherOnBuffering
    ) {
      const projected = computeProjectedPosition(room.playbackState, now);
      room.playbackState = {
        ...room.playbackState,
        isPlaying: false,
        position: projected,
        updatedAt: now,
        revision: room.playbackState.revision + 1,
      };
      this.callbacks.onPlaybackStateChanged?.(room.roomId, room.playbackState);
      const msg = this.appendSystemMessage(
        room,
        `Playback paused while ${participant.displayName} reconnects.`,
      );
      this.callbacks.onChatMessage?.(room.roomId, msg);
    }

    if (participant.disconnectTimer) {
      clearTimeout(participant.disconnectTimer);
    }

    participant.disconnectTimer = setTimeout(() => {
      participant.disconnectTimer = null;
      this.removeParticipant(roomId, participantId, 'disconnected');
    }, this.config.RECONNECT_GRACE_PERIOD_MS);
    participant.disconnectTimer.unref?.();

    this.callbacks.onRoomSnapshot?.(room.roomId, this.toSnapshot(room, false));
  }

  leaveRoom(roomId: string, participantId: string): void {
    this.removeParticipant(roomId, participantId, 'left');
  }

  private removeParticipant(
    roomId: string,
    participantId: string,
    reason: 'left' | 'disconnected',
  ): void {
    const room = this.rooms.get(roomId);
    if (!room) return;
    const participant = room.participants.get(participantId);
    if (!participant) return;

    if (participant.disconnectTimer) {
      clearTimeout(participant.disconnectTimer);
      participant.disconnectTimer = null;
    }

    room.participants.delete(participantId);
    room.bufferingParticipantIds.delete(participantId);

    if (room.activeStream?.sharerParticipantId === participantId) {
      room.activeStream = null;
      room.mediaGeneration += 1;
      room.viewingMode = 'idle';
      room.playbackState = {
        mediaId: 'none',
        mediaGeneration: room.mediaGeneration,
        isPlaying: false,
        position: 0,
        playbackRate: 1,
        updatedAt: Date.now(),
        revision: room.playbackState.revision + 1,
      };
      this.callbacks.onStreamStopped?.(
        roomId,
        room.mediaGeneration,
        `${participant.displayName} left the room.`,
      );
    }

    if (room.participants.size === 0) {
      this.deleteRoom(roomId);
      return;
    }

    if (room.hostParticipantId === participantId) {
      const nextHost = this.pickNextHost(room);
      if (nextHost) {
        nextHost.role = 'host';
        room.hostParticipantId = nextHost.id;
        this.callbacks.onHostChanged?.(roomId, nextHost.id);
        const hostMsg = this.appendSystemMessage(
          room,
          `${nextHost.displayName} is now the room host.`,
        );
        this.callbacks.onChatMessage?.(roomId, hostMsg);
      }
    }

    // Re-evaluate verification across remaining participants
    this.recomputeFileVerification(room);

    const leaveText =
      reason === 'left'
        ? `${participant.displayName} left the room.`
        : `${participant.displayName} disconnected.`;
    const msg = this.appendSystemMessage(room, leaveText);
    this.callbacks.onChatMessage?.(roomId, msg);
    this.callbacks.onParticipantLeft?.(roomId, participantId, reason);
    this.callbacks.onRoomSnapshot?.(roomId, this.toSnapshot(room, false));
  }

  private pickNextHost(room: InternalRoom): InternalParticipant | undefined {
    const all = Array.from(room.participants.values()).sort((a, b) => a.joinedAt - b.joinedAt);
    return all.find((p) => p.connected) ?? all[0];
  }

  regenerateInvite(roomId: string, actorId: string): string {
    const room = this.requireHost(roomId, actorId);
    this.inviteIndex.delete(room.inviteToken);
    const nextToken = generateInviteToken();
    room.inviteToken = nextToken;
    this.inviteIndex.set(nextToken, room.roomId);
    room.lastActivityAt = Date.now();
    return nextToken;
  }

  transferHost(roomId: string, actorId: string, targetParticipantId: string): string {
    const room = this.requireHost(roomId, actorId);
    const target = room.participants.get(targetParticipantId);
    if (!target) {
      throw new RoomError('PARTICIPANT_NOT_FOUND', 'Target participant is not in the room.');
    }
    const previousHost = room.participants.get(actorId);
    if (previousHost) previousHost.role = 'guest';
    target.role = 'host';
    room.hostParticipantId = target.id;
    room.lastActivityAt = Date.now();

    const msg = this.appendSystemMessage(room, `${target.displayName} is now the room host.`);
    this.callbacks.onChatMessage?.(roomId, msg);
    return target.id;
  }

  updatePermissions(
    roomId: string,
    actorId: string,
    patch: Partial<RoomPermissions>,
  ): RoomPermissions {
    const room = this.requireHost(roomId, actorId);
    room.permissions = {
      ...room.permissions,
      ...patch,
    };
    room.lastActivityAt = Date.now();
    return room.permissions;
  }

  changeViewingMode(
    roomId: string,
    actorId: string,
    mode: ViewingMode,
  ): { viewingMode: ViewingMode; mediaGeneration: number; playbackState: PlaybackState } {
    const room = this.requireHost(roomId, actorId);
    const now = Date.now();

    room.viewingMode = mode;
    room.mediaGeneration += 1;
    room.mediaTitle = null;
    room.activeStream = null;
    room.mismatchConfirmedByHost = false;
    room.autoPausedForBuffering = false;
    room.bufferingParticipantIds.clear();

    room.playbackState = {
      mediaId: 'none',
      mediaGeneration: room.mediaGeneration,
      isPlaying: false,
      position: 0,
      playbackRate: 1,
      updatedAt: now,
      revision: room.playbackState.revision + 1,
    };

    for (const participant of room.participants.values()) {
      participant.fileMetadata = null;
      participant.fileVerification = null;
      participant.readinessError = undefined;
      if (participant.connected) {
        participant.readiness = mode === 'synchronized_local' ? 'waiting_for_file' : 'ready';
      }
    }

    room.lastActivityAt = now;
    const modeLabel =
      mode === 'synchronized_local'
        ? 'Synchronized Local Playback'
        : mode === 'local_stream'
          ? 'Local File Streaming'
          : mode === 'screen_share'
            ? 'Screen Sharing'
            : 'Lobby';
    const msg = this.appendSystemMessage(room, `Switched viewing mode to ${modeLabel}.`);
    this.callbacks.onChatMessage?.(roomId, msg);

    return {
      viewingMode: room.viewingMode,
      mediaGeneration: room.mediaGeneration,
      playbackState: room.playbackState,
    };
  }

  changeMediaSource(
    roomId: string,
    actorId: string,
    mediaId: string,
    title: string,
  ): number {
    const room = this.requireParticipant(roomId, actorId);
    if (
      actorId !== room.hostParticipantId &&
      !room.permissions.sharedPlaybackControls
    ) {
      throw new RoomError('FORBIDDEN', 'Only the host can change the room movie.');
    }

    const now = Date.now();
    room.mediaGeneration += 1;
    room.mediaTitle = title;
    room.mismatchConfirmedByHost = false;
    room.autoPausedForBuffering = false;
    room.bufferingParticipantIds.clear();

    room.playbackState = {
      mediaId,
      mediaGeneration: room.mediaGeneration,
      isPlaying: false,
      position: 0,
      playbackRate: 1,
      updatedAt: now,
      revision: room.playbackState.revision + 1,
    };

    for (const participant of room.participants.values()) {
      if (participant.id !== actorId) {
        participant.fileMetadata = null;
        participant.fileVerification = null;
        if (participant.connected && room.viewingMode === 'synchronized_local') {
          participant.readiness = 'waiting_for_file';
        }
      }
    }

    room.lastActivityAt = now;
    return room.mediaGeneration;
  }

  submitFileMetadata(
    roomId: string,
    participantId: string,
    mediaGeneration: number,
    metadata: LocalMediaMetadata,
  ): void {
    const room = this.requireParticipant(roomId, participantId);
    if (mediaGeneration !== room.mediaGeneration) {
      throw new RoomError('STALE_GENERATION', 'Metadata belongs to a superseded media selection.');
    }

    const participant = room.participants.get(participantId)!;
    participant.fileMetadata = metadata;
    participant.fileVerification = {
      status: 'unverified',
      quickHash: null,
      fullHash: null,
      fullHashProgress: 0,
    };
    if (!room.mediaTitle) {
      room.mediaTitle = metadata.fileName;
    }
    room.mismatchConfirmedByHost = false;
    room.lastActivityAt = Date.now();
    this.recomputeFileVerification(room);
  }

  submitFileVerification(
    roomId: string,
    participantId: string,
    payload: {
      mediaGeneration: number;
      quickHash: string | null;
      fullHash: string | null;
      fullHashProgress: number;
      cancelled?: boolean;
    },
  ): void {
    const room = this.requireParticipant(roomId, participantId);
    if (payload.mediaGeneration !== room.mediaGeneration) {
      throw new RoomError('STALE_GENERATION', 'Verification belongs to a superseded media selection.');
    }

    const participant = room.participants.get(participantId)!;
    const prev = participant.fileVerification;
    participant.fileVerification = {
      status: prev?.status ?? 'unverified',
      quickHash: payload.quickHash ?? prev?.quickHash ?? null,
      fullHash: payload.cancelled ? null : (payload.fullHash ?? prev?.fullHash ?? null),
      fullHashProgress: payload.cancelled ? 0 : payload.fullHashProgress,
    };
    room.lastActivityAt = Date.now();
    this.recomputeFileVerification(room);
  }

  private recomputeFileVerification(room: InternalRoom): void {
    const participantsWithFiles = Array.from(room.participants.values()).filter(
      (p) => p.fileMetadata !== null,
    );

    if (participantsWithFiles.length < 2) {
      for (const p of participantsWithFiles) {
        if (p.fileVerification) {
          p.fileVerification = {
            ...p.fileVerification,
            status: 'unverified',
            comparedAgainstParticipantId: undefined,
            mismatchReasons: undefined,
          };
        }
      }
      return;
    }

    // Compare first two participants with files (primary 2-user watch party)
    const a = participantsWithFiles[0]!;
    const b = participantsWithFiles[1]!;
    const metaA = a.fileMetadata!;
    const metaB = b.fileMetadata!;
    const verA = a.fileVerification;
    const verB = b.fileVerification;

    const reasons: string[] = [];

    if (metaA.fileSize !== metaB.fileSize) {
      reasons.push(
        `File sizes differ (${formatBytes(metaA.fileSize)} vs ${formatBytes(metaB.fileSize)}).`,
      );
    }

    if (
      metaA.duration > 0 &&
      metaB.duration > 0 &&
      Math.abs(metaA.duration - metaB.duration) > SYNC_DEFAULTS.DURATION_MATCH_TOLERANCE_SEC
    ) {
      reasons.push(
        `Durations differ (${metaA.duration.toFixed(1)}s vs ${metaB.duration.toFixed(1)}s).`,
      );
    }

    if (verA?.quickHash && verB?.quickHash && verA.quickHash !== verB.quickHash) {
      reasons.push('Sampled file fingerprint (beginning/middle/end) does not match.');
    }

    if (verA?.fullHash && verB?.fullHash && verA.fullHash !== verB.fullHash) {
      reasons.push('Full SHA-256 cryptographic hash does not match.');
    }

    let status: FileVerificationInfo['status'] = 'unverified';
    if (reasons.length > 0) {
      status = 'mismatch';
    } else if (verA?.fullHash && verB?.fullHash && verA.fullHash === verB.fullHash) {
      status = 'fully_verified';
    } else if (verA?.quickHash && verB?.quickHash && verA.quickHash === verB.quickHash) {
      status = 'quick_match';
    }

    if (verA) {
      a.fileVerification = {
        ...verA,
        status,
        comparedAgainstParticipantId: b.id,
        mismatchReasons: reasons.length > 0 ? reasons : undefined,
      };
    }
    if (verB) {
      b.fileVerification = {
        ...verB,
        status,
        comparedAgainstParticipantId: a.id,
        mismatchReasons: reasons.length > 0 ? reasons : undefined,
      };
    }
  }

  confirmMismatch(roomId: string, actorId: string, mediaGeneration: number): void {
    const room = this.requireHost(roomId, actorId);
    if (mediaGeneration !== room.mediaGeneration) {
      throw new RoomError('STALE_GENERATION', 'Stale media generation.');
    }
    room.mismatchConfirmedByHost = true;
    const msg = this.appendSystemMessage(
      room,
      'Host confirmed playback despite mismatched movie file metadata.',
    );
    this.callbacks.onChatMessage?.(roomId, msg);
  }

  updateReadiness(
    roomId: string,
    participantId: string,
    mediaGeneration: number,
    readiness: ReadinessState,
    errorMessage?: string,
  ): void {
    const room = this.requireParticipant(roomId, participantId);
    if (mediaGeneration !== room.mediaGeneration) {
      throw new RoomError('STALE_GENERATION', 'Readiness belongs to a superseded media selection.');
    }
    const participant = room.participants.get(participantId)!;
    participant.readiness = readiness;
    participant.readinessError = errorMessage;
    participant.lastSeenAt = Date.now();
    room.lastActivityAt = Date.now();
  }

  handleBuffering(
    roomId: string,
    participantId: string,
    mediaGeneration: number,
    isBuffering: boolean,
  ): {
    playbackState?: PlaybackState;
    scheduledAction?: ScheduledPlaybackAction;
  } {
    const room = this.requireParticipant(roomId, participantId);
    if (mediaGeneration !== room.mediaGeneration) {
      throw new RoomError('STALE_GENERATION', 'Buffering event belongs to a superseded media selection.');
    }

    const participant = room.participants.get(participantId)!;
    const now = Date.now();
    room.lastActivityAt = now;

    if (room.viewingMode !== 'synchronized_local') {
      return {};
    }

    if (isBuffering) {
      participant.readiness = 'buffering';
      room.bufferingParticipantIds.add(participantId);

      if (
        room.permissions.pauseTogetherOnBuffering &&
        room.playbackState.isPlaying &&
        now - room.lastAutoResumeAt > 4000
      ) {
        const projected = computeProjectedPosition(room.playbackState, now);
        room.autoPausedForBuffering = true;
        room.playbackState = {
          ...room.playbackState,
          isPlaying: false,
          position: projected,
          updatedAt: now,
          revision: room.playbackState.revision + 1,
        };
        const msg = this.appendSystemMessage(
          room,
          `Paused for buffering (${participant.displayName}).`,
        );
        this.callbacks.onChatMessage?.(roomId, msg);
        return { playbackState: room.playbackState };
      }
      return {};
    }

    // Participant recovered from buffering
    participant.readiness = 'ready';
    room.bufferingParticipantIds.delete(participantId);

    if (
      room.autoPausedForBuffering &&
      !room.playbackState.isPlaying &&
      room.bufferingParticipantIds.size === 0 &&
      this.areAllConnectedReady(room)
    ) {
      room.autoPausedForBuffering = false;
      room.lastAutoResumeAt = now;
      const leadMs = this.config.SCHEDULED_START_MIN_LEAD_MS;
      const executeAt = now + leadMs;
      room.playbackState = {
        ...room.playbackState,
        isPlaying: true,
        updatedAt: executeAt,
        revision: room.playbackState.revision + 1,
      };
      const scheduledAction: ScheduledPlaybackAction = {
        actionId: generateId(8),
        mediaGeneration: room.mediaGeneration,
        action: 'play',
        targetPosition: room.playbackState.position,
        playbackRate: room.playbackState.playbackRate,
        executeAtServerMs: executeAt,
        revision: room.playbackState.revision,
      };
      const msg = this.appendSystemMessage(room, 'Everyone finished buffering. Resuming playback.');
      this.callbacks.onChatMessage?.(roomId, msg);
      return { playbackState: room.playbackState, scheduledAction };
    }

    return {};
  }

  startStream(
    roomId: string,
    participantId: string,
    payload: {
      mediaGeneration: number;
      mode: 'local_stream' | 'screen_share';
      quality: StreamingQualityPreset;
      hasAudio: boolean;
      title: string;
    },
  ): ActiveStreamInfo {
    const room = this.requireParticipant(roomId, participantId);
    if (payload.mode === 'local_stream' && participantId !== room.hostParticipantId) {
      throw new RoomError('FORBIDDEN', 'Only the host can start local file streaming.');
    }

    const now = Date.now();
    if (room.viewingMode !== payload.mode) {
      room.viewingMode = payload.mode;
    }
    room.mediaGeneration = Math.max(room.mediaGeneration + 1, payload.mediaGeneration + 1);
    room.mediaTitle = payload.title;
    room.activeStream = {
      sharerParticipantId: participantId,
      mode: payload.mode,
      mediaGeneration: room.mediaGeneration,
      quality: payload.quality,
      hasAudio: payload.hasAudio,
      title: payload.title,
    };
    room.playbackState = {
      mediaId: `${payload.mode}:${room.mediaGeneration}`,
      mediaGeneration: room.mediaGeneration,
      isPlaying: true,
      position: 0,
      playbackRate: 1,
      updatedAt: now,
      revision: room.playbackState.revision + 1,
    };
    room.lastActivityAt = now;
    return room.activeStream;
  }

  stopStream(roomId: string, participantId: string, mediaGeneration: number): void {
    const room = this.requireParticipant(roomId, participantId);
    if (
      room.activeStream &&
      room.activeStream.sharerParticipantId !== participantId &&
      participantId !== room.hostParticipantId
    ) {
      throw new RoomError('FORBIDDEN', 'Only the stream sharer or host can stop the stream.');
    }
    if (mediaGeneration > 0 && room.activeStream && mediaGeneration !== room.activeStream.mediaGeneration) {
      // Allow stopping if it matches current room generation too
      if (mediaGeneration !== room.mediaGeneration) {
        throw new RoomError('STALE_GENERATION', 'Stream stop refers to an old stream generation.');
      }
    }

    const now = Date.now();
    room.activeStream = null;
    room.mediaGeneration += 1;
    room.playbackState = {
      mediaId: 'none',
      mediaGeneration: room.mediaGeneration,
      isPlaying: false,
      position: 0,
      playbackRate: 1,
      updatedAt: now,
      revision: room.playbackState.revision + 1,
    };
    room.lastActivityAt = now;
  }

  handlePlaybackCommand(
    roomId: string,
    actorId: string,
    payload: {
      commandId: string;
      mediaGeneration: number;
      action: 'play' | 'pause' | 'seek' | 'rate' | 'scheduled_play';
      position?: number;
      playbackRate?: number;
      clientRttMs?: number;
    },
  ): {
    duplicate: boolean;
    playbackState: PlaybackState;
    scheduledAction?: ScheduledPlaybackAction;
  } {
    const room = this.requireParticipant(roomId, actorId);
    if (payload.mediaGeneration !== room.mediaGeneration) {
      throw new RoomError('STALE_GENERATION', 'Command rejected because movie was replaced or mode changed.');
    }

    const isHost = actorId === room.hostParticipantId;
    const guestAllowed =
      room.permissions.sharedPlaybackControls && room.viewingMode === 'synchronized_local';
    if (!isHost && !guestAllowed) {
      throw new RoomError('FORBIDDEN', 'Playback controls are currently restricted to the host.');
    }

    if (room.recentCommandIds.includes(payload.commandId)) {
      return { duplicate: true, playbackState: room.playbackState };
    }
    room.recentCommandIds.push(payload.commandId);
    if (room.recentCommandIds.length > 100) {
      room.recentCommandIds.shift();
    }

    const now = Date.now();
    room.lastActivityAt = now;
    room.autoPausedForBuffering = false;
    const projectedPos = computeProjectedPosition(room.playbackState, now);

    if (payload.action === 'play' || payload.action === 'scheduled_play') {
      if (room.viewingMode === 'synchronized_local') {
        const notReady = this.getUnreadyConnectedParticipants(room);
        if (notReady.length > 0) {
          const names = notReady.map((p) => p.displayName).join(', ');
          throw new RoomError(
            'PARTICIPANTS_NOT_READY',
            `Waiting for participant(s) to be ready: ${names}.`,
          );
        }

        const hasMismatch = Array.from(room.participants.values()).some(
          (p) => p.fileVerification?.status === 'mismatch',
        );
        if (hasMismatch && !room.mismatchConfirmedByHost) {
          throw new RoomError(
            'FILE_MISMATCH_UNCONFIRMED',
            'Movie files appear to differ. Host must confirm playback before starting.',
          );
        }
      }

      const targetPosition = payload.position ?? projectedPos;
      const rate = payload.playbackRate ?? room.playbackState.playbackRate;
      const rttLead = Math.round((payload.clientRttMs ?? 80) * 1.5 + 240);
      const leadMs = Math.max(
        this.config.SCHEDULED_START_MIN_LEAD_MS,
        Math.min(this.config.SCHEDULED_START_MAX_LEAD_MS, rttLead),
      );
      const executeAtServerMs = now + leadMs;
      const nextRevision = room.playbackState.revision + 1;

      room.playbackState = {
        ...room.playbackState,
        isPlaying: true,
        position: targetPosition,
        playbackRate: rate,
        updatedAt: executeAtServerMs,
        revision: nextRevision,
      };

      const scheduledAction: ScheduledPlaybackAction = {
        actionId: generateId(8),
        mediaGeneration: room.mediaGeneration,
        action: payload.position !== undefined ? 'seek_and_play' : 'play',
        targetPosition,
        playbackRate: rate,
        executeAtServerMs,
        revision: nextRevision,
      };

      return { duplicate: false, playbackState: room.playbackState, scheduledAction };
    }

    if (payload.action === 'pause') {
      const targetPosition = payload.position ?? projectedPos;
      room.playbackState = {
        ...room.playbackState,
        isPlaying: false,
        position: targetPosition,
        updatedAt: now,
        revision: room.playbackState.revision + 1,
      };
      return { duplicate: false, playbackState: room.playbackState };
    }

    if (payload.action === 'seek') {
      const targetPosition = Math.max(0, payload.position ?? 0);
      if (room.playbackState.isPlaying && room.viewingMode === 'synchronized_local') {
        const leadMs = this.config.SCHEDULED_START_MIN_LEAD_MS;
        const executeAtServerMs = now + leadMs;
        const nextRevision = room.playbackState.revision + 1;
        room.playbackState = {
          ...room.playbackState,
          position: targetPosition,
          updatedAt: executeAtServerMs,
          revision: nextRevision,
        };
        const scheduledAction: ScheduledPlaybackAction = {
          actionId: generateId(8),
          mediaGeneration: room.mediaGeneration,
          action: 'seek_and_play',
          targetPosition,
          playbackRate: room.playbackState.playbackRate,
          executeAtServerMs,
          revision: nextRevision,
        };
        return { duplicate: false, playbackState: room.playbackState, scheduledAction };
      }

      room.playbackState = {
        ...room.playbackState,
        position: targetPosition,
        updatedAt: now,
        revision: room.playbackState.revision + 1,
      };
      return { duplicate: false, playbackState: room.playbackState };
    }

    // action === 'rate'
    const nextRate = payload.playbackRate ?? 1;
    room.playbackState = {
      ...room.playbackState,
      position: projectedPos,
      playbackRate: nextRate,
      updatedAt: now,
      revision: room.playbackState.revision + 1,
    };
    return { duplicate: false, playbackState: room.playbackState };
  }

  updateParticipantMediaState(
    roomId: string,
    participantId: string,
    mediaState: Partial<ParticipantMediaState>,
  ): ParticipantMediaState {
    const room = this.requireParticipant(roomId, participantId);
    const participant = room.participants.get(participantId)!;
    participant.mediaState = {
      ...participant.mediaState,
      ...mediaState,
    };
    participant.lastSeenAt = Date.now();
    return participant.mediaState;
  }

  addChatMessage(roomId: string, participantId: string, text: string): ChatMessage {
    const room = this.requireParticipant(roomId, participantId);
    const participant = room.participants.get(participantId)!;
    const msg: ChatMessage = {
      id: generateId(8),
      kind: 'user',
      participantId,
      displayName: participant.displayName,
      text,
      timestamp: Date.now(),
    };
    room.chatHistory.push(msg);
    if (room.chatHistory.length > ROOM_LIMITS.MAX_CHAT_HISTORY) {
      room.chatHistory.shift();
    }
    room.lastActivityAt = msg.timestamp;
    return msg;
  }

  private appendSystemMessage(room: InternalRoom, text: string): ChatMessage {
    const msg: ChatMessage = {
      id: generateId(8),
      kind: 'system',
      participantId: null,
      displayName: 'CineTogether',
      text,
      timestamp: Date.now(),
    };
    room.chatHistory.push(msg);
    if (room.chatHistory.length > ROOM_LIMITS.MAX_CHAT_HISTORY) {
      room.chatHistory.shift();
    }
    return msg;
  }

  private areAllConnectedReady(room: InternalRoom): boolean {
    return this.getUnreadyConnectedParticipants(room).length === 0;
  }

  private getUnreadyConnectedParticipants(room: InternalRoom): InternalParticipant[] {
    const unready: InternalParticipant[] = [];
    for (const p of room.participants.values()) {
      if (p.connected && p.readiness !== 'ready') {
        unready.push(p);
      }
    }
    return unready;
  }

  requireRoom(roomId: string): InternalRoom {
    const room = this.rooms.get(roomId);
    if (!room) {
      throw new RoomError('ROOM_NOT_FOUND', 'Room does not exist or has expired.');
    }
    return room;
  }

  requireParticipant(roomId: string, participantId: string): InternalRoom {
    const room = this.requireRoom(roomId);
    if (!room.participants.has(participantId)) {
      throw new RoomError('UNAUTHORIZED', 'You are not a member of this room.');
    }
    return room;
  }

  requireHost(roomId: string, participantId: string): InternalRoom {
    const room = this.requireParticipant(roomId, participantId);
    if (room.hostParticipantId !== participantId) {
      throw new RoomError('FORBIDDEN', 'Only the room host can perform this action.');
    }
    return room;
  }

  toPublicParticipant(p: InternalParticipant): ParticipantPublic {
    return {
      id: p.id,
      displayName: p.displayName,
      role: p.role,
      connected: p.connected,
      joinedAt: p.joinedAt,
      lastSeenAt: p.lastSeenAt,
      readiness: p.readiness,
      readinessError: p.readinessError,
      mediaState: { ...p.mediaState },
      fileMetadata: p.fileMetadata ? { ...p.fileMetadata } : null,
      fileVerification: p.fileVerification ? { ...p.fileVerification } : null,
    };
  }

  toSnapshot(room: InternalRoom, includeInviteToken: boolean): RoomSnapshot {
    return {
      roomId: room.roomId,
      roomName: room.roomName,
      inviteToken: includeInviteToken ? room.inviteToken : undefined,
      hasPassword: room.passwordHash !== null,
      maxParticipants: room.maxParticipants,
      createdAt: room.createdAt,
      expiresAt: room.expiresAt,
      viewingMode: room.viewingMode,
      mediaGeneration: room.mediaGeneration,
      mediaTitle: room.mediaTitle,
      mismatchConfirmedByHost: room.mismatchConfirmedByHost,
      hostParticipantId: room.hostParticipantId,
      permissions: { ...room.permissions },
      playbackState: { ...room.playbackState },
      activeStream: room.activeStream ? { ...room.activeStream } : null,
      participants: Array.from(room.participants.values()).map((p) =>
        this.toPublicParticipant(p),
      ),
      chatHistory: [...room.chatHistory],
    };
  }

  cleanupExpiredRooms(now = Date.now()): number {
    let removed = 0;
    for (const room of this.rooms.values()) {
      const isLifetimeExpired = now >= room.expiresAt;
      const allDisconnected = Array.from(room.participants.values()).every((p) => !p.connected);
      const isIdleExpired =
        allDisconnected && now - room.lastActivityAt >= this.config.ROOM_IDLE_TIMEOUT_MS;

      if (isLifetimeExpired) {
        this.expireRoom(room, 'This watch party reached its maximum duration.');
        removed += 1;
      } else if (isIdleExpired) {
        this.expireRoom(room, 'This watch party expired due to inactivity.');
        removed += 1;
      }
    }
    return removed;
  }

  private expireRoom(room: InternalRoom, reason: string): void {
    this.callbacks.onRoomExpired?.(room.roomId, reason);
    this.deleteRoom(room.roomId);
  }

  private deleteRoom(roomId: string): void {
    const room = this.rooms.get(roomId);
    if (!room) return;
    for (const p of room.participants.values()) {
      if (p.disconnectTimer) {
        clearTimeout(p.disconnectTimer);
        p.disconnectTimer = null;
      }
    }
    this.inviteIndex.delete(room.inviteToken);
    this.rooms.delete(roomId);
  }
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let value = bytes / 1024;
  let unitIdx = 0;
  while (value >= 1024 && unitIdx < units.length - 1) {
    value /= 1024;
    unitIdx += 1;
  }
  return `${value.toFixed(2)} ${units[unitIdx]}`;
}
