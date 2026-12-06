import { describe, expect, it } from 'vitest';
import { loadConfig } from '../../apps/server/src/config/env.js';
import { RoomError, RoomManager } from '../../apps/server/src/rooms/RoomManager.js';

describe('RoomManager Core Logic', () => {
  const testConfig = loadConfig({
    NODE_ENV: 'test',
    ROOM_MAX_LIFETIME_MS: '120000',
    ROOM_IDLE_TIMEOUT_MS: '60000',
    RECONNECT_GRACE_PERIOD_MS: '5000',
  });

  it('creates rooms with unique tokens and enforces capacity & password', () => {
    const manager = new RoomManager(testConfig);
    const { room, participant: host } = manager.createRoom({
      displayName: 'Alex',
      roomName: 'Sci-Fi Night',
      password: 'secret',
      socketId: 'sock-1',
    });

    expect(room.inviteToken.length).toBeGreaterThanOrEqual(20);
    expect(host.role).toBe('host');

    expect(() =>
      manager.joinRoom({
        inviteToken: room.inviteToken,
        displayName: 'Sam',
        password: 'wrong',
        socketId: 'sock-2',
      }),
    ).toThrowError(RoomError);

    const { participant: guest } = manager.joinRoom({
      inviteToken: room.inviteToken,
      displayName: 'Sam',
      password: 'secret',
      socketId: 'sock-2',
    });
    expect(guest.role).toBe('guest');

    expect(() =>
      manager.joinRoom({
        inviteToken: room.inviteToken,
        displayName: 'Third',
        password: 'secret',
        socketId: 'sock-3',
      }),
    ).toThrow(/maximum capacity/i);
  });

  it('enforces mediaGeneration, readiness, and host permissions on playback commands', () => {
    const manager = new RoomManager(testConfig);
    const { room, participant: host } = manager.createRoom({
      displayName: 'Host',
      socketId: 's1',
    });
    const { participant: guest } = manager.joinRoom({
      inviteToken: room.inviteToken,
      displayName: 'Guest',
      socketId: 's2',
    });

    // Guest cannot command playback when shared controls are off
    expect(() =>
      manager.handlePlaybackCommand(room.roomId, guest.id, {
        commandId: 'c1',
        mediaGeneration: room.mediaGeneration,
        action: 'play',
      }),
    ).toThrow(/restricted to the host/i);

    // Host cannot play while participants are waiting_for_file
    expect(() =>
      manager.handlePlaybackCommand(room.roomId, host.id, {
        commandId: 'c2',
        mediaGeneration: room.mediaGeneration,
        action: 'play',
      }),
    ).toThrow(/waiting for participant/i);

    manager.updateReadiness(room.roomId, host.id, room.mediaGeneration, 'ready');
    manager.updateReadiness(room.roomId, guest.id, room.mediaGeneration, 'ready');

    const playResult = manager.handlePlaybackCommand(room.roomId, host.id, {
      commandId: 'c3',
      mediaGeneration: room.mediaGeneration,
      action: 'play',
      position: 10,
    });
    expect(playResult.playbackState.isPlaying).toBe(true);
    expect(playResult.scheduledAction?.targetPosition).toBe(10);

    // Stale generation command is rejected after mode change
    const oldGen = room.mediaGeneration;
    manager.changeViewingMode(room.roomId, host.id, 'local_stream');
    expect(() =>
      manager.handlePlaybackCommand(room.roomId, host.id, {
        commandId: 'c4',
        mediaGeneration: oldGen,
        action: 'pause',
      }),
    ).toThrow(/superseded|replaced/i);
  });

  it('evaluates 2-stage file verification (quick_match, fully_verified, mismatch)', () => {
    const manager = new RoomManager(testConfig);
    const { room, participant: host } = manager.createRoom({
      displayName: 'Host',
      socketId: 's1',
    });
    const { participant: guest } = manager.joinRoom({
      inviteToken: room.inviteToken,
      displayName: 'Guest',
      socketId: 's2',
    });

    const baseMeta = {
      fileName: 'movie-a.mp4',
      fileSize: 2_500_000_000,
      mimeType: 'video/mp4',
      duration: 5400.2,
      width: 3840,
      height: 2160,
      codecCompatible: true,
    };

    manager.submitFileMetadata(room.roomId, host.id, room.mediaGeneration, baseMeta);
    manager.submitFileMetadata(room.roomId, guest.id, room.mediaGeneration, {
      ...baseMeta,
      fileName: 'renamed-movie.mp4',
    });

    manager.submitFileVerification(room.roomId, host.id, {
      mediaGeneration: room.mediaGeneration,
      quickHash: 'abc123',
      fullHash: null,
      fullHashProgress: 0,
    });
    manager.submitFileVerification(room.roomId, guest.id, {
      mediaGeneration: room.mediaGeneration,
      quickHash: 'abc123',
      fullHash: null,
      fullHashProgress: 0,
    });

    expect(host.fileVerification?.status).toBe('quick_match');
    expect(guest.fileVerification?.status).toBe('quick_match');

    // Now complete Stage 2 full hash
    manager.submitFileVerification(room.roomId, host.id, {
      mediaGeneration: room.mediaGeneration,
      quickHash: 'abc123',
      fullHash: 'deadbeef',
      fullHashProgress: 1,
    });
    manager.submitFileVerification(room.roomId, guest.id, {
      mediaGeneration: room.mediaGeneration,
      quickHash: 'abc123',
      fullHash: 'deadbeef',
      fullHashProgress: 1,
    });

    expect(host.fileVerification?.status).toBe('fully_verified');

    // Submit mismatched file size
    manager.submitFileMetadata(room.roomId, guest.id, room.mediaGeneration, {
      ...baseMeta,
      fileSize: 1_900_000_000,
    });
    expect(host.fileVerification?.status).toBe('mismatch');
  });

  it('expires rooms past lifetime and cleans up empty rooms', () => {
    const manager = new RoomManager(testConfig);
    const { room, participant: host } = manager.createRoom({
      displayName: 'Host',
      socketId: 's1',
    });
    const removed = manager.cleanupExpiredRooms(room.expiresAt + 1000);
    expect(removed).toBe(1);
    expect(manager.getRoomCount()).toBe(0);

    const { room: r2, participant: h2 } = manager.createRoom({
      displayName: 'Host2',
      socketId: 's2',
    });
    manager.leaveRoom(r2.roomId, h2.id);
    expect(manager.getRoomCount()).toBe(0);
    expect(host.id).not.toBe(h2.id);
  });

  it('disables pauseTogetherOnBuffering by default and prevents auto-resuming intentional pauses', () => {
    const manager = new RoomManager(testConfig);
    const { room, participant: host } = manager.createRoom({
      displayName: 'Host',
      socketId: 's1',
    });
    const { participant: guest } = manager.joinRoom({
      inviteToken: room.inviteToken,
      displayName: 'Guest',
      socketId: 's2',
    });
    expect(room.permissions.pauseTogetherOnBuffering).toBe(false);

    manager.updateReadiness(room.roomId, host.id, room.mediaGeneration, 'ready');
    manager.updateReadiness(room.roomId, guest.id, room.mediaGeneration, 'ready');
    manager.handlePlaybackCommand(room.roomId, host.id, {
      commandId: 'cmd-start',
      mediaGeneration: room.mediaGeneration,
      action: 'play',
      position: 0,
    });

    // Buffering event with pauseTogetherOnBuffering=false does NOT pause room
    const ignored = manager.handleBuffering(room.roomId, guest.id, room.mediaGeneration, true);
    expect(ignored.playbackState).toBeUndefined();
    expect(room.playbackState.isPlaying).toBe(true);

    // Enable opt-in pauseTogetherOnBuffering
    manager.updatePermissions(room.roomId, host.id, { pauseTogetherOnBuffering: true });
    const pausedByBuffering = manager.handleBuffering(
      room.roomId,
      guest.id,
      room.mediaGeneration,
      true,
    );
    expect(pausedByBuffering.playbackState?.isPlaying).toBe(false);

    // Host intentionally issues pause -> clears autoPausedForBuffering
    manager.handlePlaybackCommand(room.roomId, host.id, {
      commandId: 'cmd-manual-pause',
      mediaGeneration: room.mediaGeneration,
      action: 'pause',
    });

    // Guest recovers from buffering -> must NOT auto-resume intentional pause
    const afterManualPause = manager.handleBuffering(
      room.roomId,
      guest.id,
      room.mediaGeneration,
      false,
    );
    expect(afterManualPause.scheduledAction).toBeUndefined();
    expect(room.playbackState.isPlaying).toBe(false);
  });
});
