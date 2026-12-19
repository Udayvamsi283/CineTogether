import { afterEach, describe, expect, it, vi } from 'vitest';
import type { IceServerConfig } from '@cinetogether/shared';
import {
  PeerConnectionManager,
  summarizeIceServers,
} from '../../apps/client/src/lib/webrtc/PeerConnectionManager.js';

interface RecordedPc {
  config: RTCConfiguration;
  setConfigurationCalls: RTCConfiguration[];
  connectionState: RTCPeerConnectionState;
  iceConnectionState: RTCIceConnectionState;
  iceGatheringState: RTCIceGatheringState;
  signalingState: RTCSignalingState;
  close: () => void;
  getTransceivers: () => RTCRtpTransceiver[];
  getSenders: () => RTCRtpSender[];
  addTransceiver: () => RTCRtpTransceiver;
  createOffer: () => Promise<RTCSessionDescriptionInit>;
  setLocalDescription: () => Promise<void>;
  restartIce: () => void;
}

describe('PeerConnectionManager ICE Propagation', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('summarizes STUN and TURN server availability accurately', () => {
    expect(
      summarizeIceServers([{ urls: ['stun:stun.l.google.com:19302'] }]),
    ).toEqual({ hasStunServer: true, hasTurnServer: false });

    expect(
      summarizeIceServers([
        { urls: 'stun:stun.l.google.com:19302' },
        { urls: 'turns:global.relay.metered.ca:443?transport=tcp', username: 'u', credential: 'c' },
      ]),
    ).toEqual({ hasStunServer: true, hasTurnServer: true });
  });

  it('propagates ICE servers and iceTransportPolicy to both communication and media peer connections', async () => {
    const createdPcs: RecordedPc[] = [];

    class FakeMediaStream {
      addTrack() {}
      removeTrack() {}
      getTracks() {
        return [];
      }
      getVideoTracks() {
        return [];
      }
      getAudioTracks() {
        return [];
      }
    }

    class FakeRTCPeerConnection implements RecordedPc {
      config: RTCConfiguration;
      setConfigurationCalls: RTCConfiguration[] = [];
      connectionState: RTCPeerConnectionState = 'new';
      iceConnectionState: RTCIceConnectionState = 'new';
      iceGatheringState: RTCIceGatheringState = 'new';
      signalingState: RTCSignalingState = 'stable';

      constructor(config: RTCConfiguration = {}) {
        this.config = config;
        createdPcs.push(this);
      }

      setConfiguration(next: RTCConfiguration) {
        this.setConfigurationCalls.push(next);
        this.config = next;
      }

      close() {
        this.connectionState = 'closed';
      }

      getTransceivers() {
        return [];
      }

      getSenders() {
        return [];
      }

      addTransceiver() {
        return {} as RTCRtpTransceiver;
      }

      async createOffer() {
        return { type: 'offer' as RTCSdpType, sdp: 'v=0' };
      }

      async setLocalDescription() {}

      restartIce() {}
    }

    vi.stubGlobal('MediaStream', FakeMediaStream);
    vi.stubGlobal('RTCPeerConnection', FakeRTCPeerConnection);

    const manager = new PeerConnectionManager({
      sendDescription: vi.fn(),
      sendIceCandidate: vi.fn(),
      sendRestart: vi.fn(),
      sendClose: vi.fn(),
      onRemoteTrack: vi.fn(),
      onRemoteStreamCleared: vi.fn(),
      onConnectionStateChange: vi.fn(),
    });

    const initialIce: IceServerConfig[] = [
      { urls: 'stun:stun.l.google.com:19302' },
      { urls: 'turn:global.relay.metered.ca:80', username: 'u1', credential: 'c1' },
    ];

    manager.configure({
      roomId: 'room-1',
      localParticipantId: 'p-1',
      iceServers: initialIce,
      iceTransportPolicy: 'all',
    });

    await manager.ensureChannel('communication', 'p-2', 1, null);
    await manager.ensureChannel('media', 'p-2', 2, null);

    expect(createdPcs).toHaveLength(2);
    expect(createdPcs[0]?.config.iceTransportPolicy).toBe('all');
    expect(createdPcs[1]?.config.iceTransportPolicy).toBe('all');
    expect(createdPcs[0]?.config.iceServers).toEqual(initialIce);
    expect(createdPcs[1]?.config.iceServers).toEqual(initialIce);

    // Toggling developer Force TURN Relay updates both open channels
    const refreshedIce: IceServerConfig[] = [
      { urls: 'stun:stun.l.google.com:19302' },
      { urls: 'turns:global.relay.metered.ca:443?transport=tcp', username: 'u2', credential: 'c2' },
    ];
    manager.updateIceConfiguration({
      iceServers: refreshedIce,
      iceTransportPolicy: 'relay',
    });

    expect(createdPcs[0]?.setConfigurationCalls).toHaveLength(1);
    expect(createdPcs[1]?.setConfigurationCalls).toHaveLength(1);
    expect(createdPcs[0]?.config.iceTransportPolicy).toBe('relay');
    expect(createdPcs[1]?.config.iceTransportPolicy).toBe('relay');
    expect(createdPcs[1]?.config.iceServers).toEqual(refreshedIce);
    expect(manager.getIceSummary()).toEqual({
      iceServers: refreshedIce,
      iceTransportPolicy: 'relay',
      hasStunServer: true,
      hasTurnServer: true,
    });

    manager.closeAll();
  });
});
