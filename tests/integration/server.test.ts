import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { io as ioClient, type Socket } from 'socket.io-client';
import type {
  AckResponse,
  ClientToServerEvents,
  IceConfigurationPayload,
  RoomSessionCredentials,
  ServerToClientEvents,
} from '@cinetogether/shared';
import { createAppServer } from '../../apps/server/src/app.js';
import { loadConfig } from '../../apps/server/src/config/env.js';

type ClientSock = Socket<ServerToClientEvents, ClientToServerEvents>;

function connectClient(baseUrl: string): Promise<ClientSock> {
  return new Promise((resolve, reject) => {
    const client: ClientSock = ioClient(baseUrl, {
      transports: ['websocket'],
      forceNew: true,
    });
    client.on('connect', () => resolve(client));
    client.on('connect_error', reject);
  });
}

describe('CineTogether Server Integration Tests', () => {
  const cfg = loadConfig({
    NODE_ENV: 'test',
    PORT: '0',
    APP_ORIGIN: '*',
    RECONNECT_GRACE_PERIOD_MS: '5000',
  });

  const server = createAppServer(cfg);
  let baseUrl = '';

  beforeAll(async () => {
    await new Promise<void>((resolve) => {
      server.httpServer.listen(0, '127.0.0.1', () => resolve());
    });
    const addr = server.httpServer.address();
    if (!addr || typeof addr === 'string') {
      throw new Error('Unexpected server address');
    }
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterAll(async () => {
    await server.close();
  });

  it('serves health and capabilities endpoints', async () => {
    const health = await request(server.app).get('/api/health').expect(200);
    expect(health.body.status).toBe('ok');
    expect(typeof health.body.activeRooms).toBe('number');
    expect(health.body.turnProvider).toBeDefined();
    expect(typeof health.body.turnConfigured).toBe('boolean');
    expect(typeof health.body.stunServerCount).toBe('number');

    const caps = await request(server.app).get('/api/capabilities').expect(200);
    expect(caps.body.maxRoomCapacity).toBe(2);
  });

  it('allows packaged Electron origin app://cinetogether under strict CORS while blocking unknown origins', async () => {
    const strictCfg = loadConfig({
      NODE_ENV: 'production',
      PORT: '0',
      APP_ORIGIN: 'http://localhost:5173',
      ALLOW_DESKTOP_ORIGIN: 'true',
    });
    const strictServer = createAppServer(strictCfg);

    const desktopCors = await request(strictServer.app)
      .get('/api/health')
      .set('Origin', 'app://cinetogether')
      .expect(200);
    expect(desktopCors.headers['access-control-allow-origin']).toBe('app://cinetogether');

    const evilCors = await request(strictServer.app)
      .get('/api/health')
      .set('Origin', 'https://evil.example.com');
    expect(evilCors.headers['access-control-allow-origin']).toBeUndefined();

    await strictServer.close();
  });

  it('supports full room lifecycle, auth, sync playback, chat, signaling, mode switch, and resume', async () => {
    const hostClient = await connectClient(baseUrl);
    const guestClient = await connectClient(baseUrl);
    const outsiderClient = await connectClient(baseUrl);

    try {
      // 1. Host creates room
      const createRes = await new Promise<AckResponse<RoomSessionCredentials>>((resolve) => {
        hostClient.emit(
          'room:create',
          { displayName: 'Alice', roomName: 'Movie Party' },
          resolve,
        );
      });
      expect(createRes.ok).toBe(true);
      if (!createRes.ok) return;

      const { roomId, inviteToken, participantId: hostId } = createRes.data;
      expect(inviteToken).toBeTruthy();

      // 2. Reject invalid invite
      const badJoin = await new Promise<AckResponse<RoomSessionCredentials>>((resolve) => {
        guestClient.emit(
          'room:join',
          { inviteToken: 'invalid-token-123', displayName: 'Bob' },
          resolve,
        );
      });
      expect(badJoin.ok).toBe(false);

      // 3. Guest joins successfully
      const joinRes = await new Promise<AckResponse<RoomSessionCredentials>>((resolve) => {
        guestClient.emit(
          'room:join',
          { inviteToken: inviteToken!, displayName: 'Bob' },
          resolve,
        );
      });
      expect(joinRes.ok).toBe(true);
      if (!joinRes.ok) return;
      const { participantId: guestId, sessionToken: guestSessionToken } = joinRes.data;

      // 4. Reject 3rd participant (capacity = 2)
      const fullRes = await new Promise<AckResponse<RoomSessionCredentials>>((resolve) => {
        outsiderClient.emit(
          'room:join',
          { inviteToken: inviteToken!, displayName: 'Charlie' },
          resolve,
        );
      });
      expect(fullRes.ok).toBe(false);
      if (!fullRes.ok) expect(fullRes.error.code).toBe('ROOM_FULL');

      // 5. Reject unauthorized WebRTC signaling from outsider
      const badRtc = await new Promise<AckResponse>((resolve) => {
        outsiderClient.emit(
          'rtc:description',
          {
            roomId,
            targetParticipantId: hostId,
            purpose: 'communication',
            peerGeneration: 1,
            description: { type: 'offer', sdp: 'v=0\r\n' },
          },
          resolve,
        );
      });
      expect(badRtc.ok).toBe(false);

      // 6. Readiness + authoritative playback + scheduled start
      await new Promise<void>((resolve) => {
        hostClient.emit('media:readiness', { mediaGeneration: 1, readiness: 'ready' }, () =>
          resolve(),
        );
      });
      await new Promise<void>((resolve) => {
        guestClient.emit('media:readiness', { mediaGeneration: 1, readiness: 'ready' }, () =>
          resolve(),
        );
      });

      const scheduledPromise = new Promise<{ targetPosition: number }>((resolve) => {
        guestClient.once('playback:scheduled-action', ({ scheduledAction }) => {
          resolve(scheduledAction);
        });
      });

      const playAck = await new Promise<AckResponse<{ playbackState: { isPlaying: boolean } }>>(
        (resolve) => {
          hostClient.emit(
            'playback:command',
            {
              commandId: 'cmd-play-1',
              mediaGeneration: 1,
              action: 'play',
              position: 25,
            },
            resolve,
          );
        },
      );
      expect(playAck.ok).toBe(true);
      const scheduled = await scheduledPromise;
      expect(scheduled.targetPosition).toBe(25);

      // 7. Enable shared playback controls so guest can pause
      await new Promise<void>((resolve) => {
        hostClient.emit('room:permissions', { sharedPlaybackControls: true }, () => resolve());
      });
      const pauseAck = await new Promise<AckResponse<{ playbackState: { isPlaying: boolean } }>>(
        (resolve) => {
          guestClient.emit(
            'playback:command',
            { commandId: 'cmd-pause-1', mediaGeneration: 1, action: 'pause', position: 30 },
            resolve,
          );
        },
      );
      expect(pauseAck.ok).toBe(true);
      if (pauseAck.ok) expect(pauseAck.data.playbackState.isPlaying).toBe(false);

      // 8. Chat delivery & invalid payload rejection
      const chatPromise = new Promise<string>((resolve) => {
        const onChat = ({ message }: { message: { kind: string; text: string } }) => {
          if (message.kind === 'user') {
            guestClient.off('chat:message', onChat);
            resolve(message.text);
          }
        };
        guestClient.on('chat:message', onChat);
      });
      await new Promise<void>((resolve, reject) => {
        hostClient.emit('chat:send', { clientMessageId: 'msg-1', text: 'Popcorn ready!' }, (res) => {
          if (res.ok) resolve();
          else reject(new Error(res.error.message));
        });
      });
      expect(await chatPromise).toBe('Popcorn ready!');

      const invalidChat = await new Promise<AckResponse>((resolve) => {
        hostClient.emit('chat:send', { clientMessageId: 'msg-2', text: '   ' }, resolve);
      });
      expect(invalidChat.ok).toBe(false);

      // 9. Mode switch + stream start/stop
      const modeRes = await new Promise<AckResponse<{ mediaGeneration: number }>>((resolve) => {
        hostClient.emit('media:mode-change', { mode: 'local_stream' }, resolve);
      });
      expect(modeRes.ok).toBe(true);
      if (!modeRes.ok) return;

      const streamRes = await new Promise<AckResponse>((resolve) => {
        hostClient.emit(
          'media:stream-start',
          {
            mediaGeneration: modeRes.data.mediaGeneration,
            mode: 'local_stream',
            quality: '1080p',
            hasAudio: true,
            title: 'test.mp4',
          },
          resolve,
        );
      });
      expect(streamRes.ok).toBe(true);

      // 9b. Joined participant can refresh ICE config; unjoined socket is rejected
      const refreshAck = await new Promise<AckResponse<IceConfigurationPayload>>((resolve) => {
        hostClient.emit('rtc:refresh-ice', resolve);
      });
      expect(refreshAck.ok).toBe(true);
      if (refreshAck.ok) {
        expect(Array.isArray(refreshAck.data.iceServers)).toBe(true);
        expect(refreshAck.data.turnProvider).toBeDefined();
      }

      const outsiderIceAck = await new Promise<AckResponse<IceConfigurationPayload>>((resolve) => {
        outsiderClient.emit('rtc:refresh-ice', resolve);
      });
      expect(outsiderIceAck.ok).toBe(false);

      // 10. Guest disconnect and reconnect via room:resume
      guestClient.disconnect();
      const guestReconnected = await connectClient(baseUrl);
      const resumeRes = await new Promise<AckResponse<RoomSessionCredentials>>((resolve) => {
        guestReconnected.emit(
          'room:resume',
          { roomId, participantId: guestId, sessionToken: guestSessionToken },
          resolve,
        );
      });
      expect(resumeRes.ok).toBe(true);
      if (resumeRes.ok) {
        expect(resumeRes.data.snapshot.participants).toHaveLength(2);
      }

      guestReconnected.disconnect();
      hostClient.disconnect();
      outsiderClient.disconnect();
    } finally {
      hostClient.close();
      guestClient.close();
      outsiderClient.close();
    }
  });
});
