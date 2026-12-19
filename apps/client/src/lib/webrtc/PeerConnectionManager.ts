import {
  STREAMING_QUALITY_PRESETS,
  type IceServerConfig,
  type StreamingQualityPreset,
  type WebRtcControlPayload,
  type WebRtcDescriptionPayload,
  type WebRtcIceCandidatePayload,
  type WebRtcPurpose,
} from '@cinetogether/shared';

export type SdpNegotiationStatus = 'idle' | 'negotiating' | 'stable' | 'failed';

export interface RtcChannelStats {
  purpose: WebRtcPurpose;
  connectionState: RTCPeerConnectionState | 'closed';
  iceConnectionState: RTCIceConnectionState | 'closed';
  iceGatheringState: RTCIceGatheringState | 'complete';
  signalingState: RTCSignalingState | 'closed';
  sdpNegotiationStatus: SdpNegotiationStatus;
  iceTransportPolicy: RTCIceTransportPolicy;
  hasStunServer: boolean;
  hasTurnServer: boolean;
  candidateType: string | null;
  localCandidateType: string | null;
  remoteCandidateType: string | null;
  isRelayed: boolean | null;
  localCandidateProtocol: string | null;
  iceCandidateErrorCount: number;
  lastIceCandidateError: string | null;
  iceRestartAttempts: number;
  localVideoTrackState: MediaStreamTrackState | 'none';
  localAudioTrackState: MediaStreamTrackState | 'none';
  remoteVideoTrackState: MediaStreamTrackState | 'none';
  remoteAudioTrackState: MediaStreamTrackState | 'none';
  rttMs: number | null;
  sendBitrateKbps: number | null;
  receiveBitrateKbps: number | null;
  availableOutgoingBitrateKbps: number | null;
  bytesSent: number | null;
  bytesReceived: number | null;
  videoWidth: number | null;
  videoHeight: number | null;
  framesPerSecond: number | null;
  framesEncoded: number | null;
  framesSent: number | null;
  framesReceived: number | null;
  framesDecoded: number | null;
  framesDropped: number | null;
  packetLossPct: number | null;
  jitterMs: number | null;
  codecName: string | null;
  qualityLimitationReason: string | null;
  updatedAt: number;
}

interface PreviousBytesSample {
  timestampMs: number;
  bytesSent: number;
  bytesReceived: number;
}

interface ManagedChannel {
  purpose: WebRtcPurpose;
  remoteParticipantId: string;
  peerGeneration: number;
  polite: boolean;
  pc: RTCPeerConnection;
  makingOffer: boolean;
  pendingNegotiation: boolean;
  ignoreOffer: boolean;
  isSettingRemoteAnswerPending: boolean;
  sdpNegotiationStatus: SdpNegotiationStatus;
  pendingCandidates: RTCIceCandidateInit[];
  remoteStream: MediaStream;
  prevStatsSample: PreviousBytesSample | null;
  sendersByKind: Map<'audio' | 'video', RTCRtpSender>;
  iceCandidateErrorCount: number;
  lastIceCandidateError: string | null;
  iceRestartAttempts: number;
  lastIceRestartAtMs: number;
}

export interface PeerSignalingCallbacks {
  sendDescription: (payload: WebRtcDescriptionPayload) => void;
  sendIceCandidate: (payload: WebRtcIceCandidatePayload) => void;
  sendRestart: (payload: WebRtcControlPayload) => void;
  sendClose: (payload: WebRtcControlPayload) => void;
  onRemoteTrack: (purpose: WebRtcPurpose, stream: MediaStream, track: MediaStreamTrack) => void;
  onRemoteStreamCleared: (purpose: WebRtcPurpose) => void;
  onConnectionStateChange: (purpose: WebRtcPurpose, state: RTCPeerConnectionState) => void;
  onIceConnectionStateChange?: (purpose: WebRtcPurpose, state: RTCIceConnectionState) => void;
  onNeedFreshIceServers?: () => Promise<void>;
}

const MAX_AUTO_ICE_RESTARTS = 3;
const ICE_RESTART_COOLDOWN_MS = 3500;

export function summarizeIceServers(servers: IceServerConfig[]): {
  hasStunServer: boolean;
  hasTurnServer: boolean;
} {
  let hasStunServer = false;
  let hasTurnServer = false;
  for (const server of servers) {
    const urls = Array.isArray(server.urls) ? server.urls : [server.urls];
    for (const url of urls) {
      if (/^stuns?:/i.test(url)) hasStunServer = true;
      if (/^turns?:/i.test(url)) hasTurnServer = true;
    }
  }
  return { hasStunServer, hasTurnServer };
}

export class PeerConnectionManager {
  private readonly channels = new Map<WebRtcPurpose, ManagedChannel>();
  private roomId: string | null = null;
  private localParticipantId: string | null = null;
  private iceServers: IceServerConfig[] = [];
  private iceTransportPolicy: RTCIceTransportPolicy = 'all';

  constructor(private readonly callbacks: PeerSignalingCallbacks) {}

  configure(params: {
    roomId: string;
    localParticipantId: string;
    iceServers: IceServerConfig[];
    iceTransportPolicy?: RTCIceTransportPolicy;
  }): void {
    this.roomId = params.roomId;
    this.localParticipantId = params.localParticipantId;
    this.iceServers = params.iceServers;
    if (params.iceTransportPolicy) {
      this.iceTransportPolicy = params.iceTransportPolicy;
    }
    this.applyConfigurationToOpenChannels();
  }

  updateIceConfiguration(params: {
    iceServers?: IceServerConfig[];
    iceTransportPolicy?: RTCIceTransportPolicy;
  }): void {
    if (params.iceServers) {
      this.iceServers = params.iceServers;
    }
    if (params.iceTransportPolicy) {
      this.iceTransportPolicy = params.iceTransportPolicy;
    }
    this.applyConfigurationToOpenChannels();
  }

  getIceSummary(): {
    iceServers: IceServerConfig[];
    iceTransportPolicy: RTCIceTransportPolicy;
    hasStunServer: boolean;
    hasTurnServer: boolean;
  } {
    return {
      iceServers: this.iceServers,
      iceTransportPolicy: this.iceTransportPolicy,
      ...summarizeIceServers(this.iceServers),
    };
  }

  private applyConfigurationToOpenChannels(): void {
    for (const channel of this.channels.values()) {
      if (channel.pc.connectionState === 'closed') continue;
      try {
        channel.pc.setConfiguration({
          iceServers: this.iceServers as RTCIceServer[],
          iceTransportPolicy: this.iceTransportPolicy,
        });
      } catch {
        // Ignore if browser rejects dynamic setConfiguration in current state
      }
    }
  }

  private async trySendOffer(channel: ManagedChannel): Promise<void> {
    if (this.channels.get(channel.purpose) !== channel) return;
    if (channel.pc.connectionState === 'closed') return;

    if (channel.makingOffer || channel.pc.signalingState !== 'stable') {
      channel.pendingNegotiation = true;
      return;
    }

    try {
      channel.makingOffer = true;
      channel.pendingNegotiation = false;
      channel.sdpNegotiationStatus = 'negotiating';
      await channel.pc.setLocalDescription();
      if (channel.pc.localDescription && this.roomId) {
        this.callbacks.sendDescription({
          roomId: this.roomId,
          targetParticipantId: channel.remoteParticipantId,
          purpose: channel.purpose,
          peerGeneration: channel.peerGeneration,
          description: {
            type: channel.pc.localDescription.type as 'offer' | 'answer',
            sdp: channel.pc.localDescription.sdp,
          },
        });
      }
    } catch {
      channel.sdpNegotiationStatus = 'failed';
      channel.pendingNegotiation = true;
    } finally {
      channel.makingOffer = false;
    }
  }

  async ensureChannel(
    purpose: WebRtcPurpose,
    remoteParticipantId: string,
    peerGeneration?: number,
    localStream?: MediaStream | null,
  ): Promise<RTCPeerConnection> {
    const existing = this.channels.get(purpose);
    if (
      existing &&
      existing.remoteParticipantId === remoteParticipantId &&
      existing.pc.connectionState !== 'closed' &&
      (peerGeneration === undefined || existing.peerGeneration === peerGeneration)
    ) {
      if (localStream) {
        await this.attachLocalStream(purpose, localStream);
      }
      return existing.pc;
    }

    if (existing) {
      this.closeChannel(purpose, false);
    }

    if (!this.roomId || !this.localParticipantId) {
      throw new Error('PeerConnectionManager is not configured with room session.');
    }

    const gen = peerGeneration ?? (existing ? existing.peerGeneration + 1 : 1);
    const polite = this.localParticipantId < remoteParticipantId;

    const pc = new RTCPeerConnection({
      iceServers: this.iceServers as RTCIceServer[],
      iceTransportPolicy: this.iceTransportPolicy,
      iceCandidatePoolSize: 2,
    });

    const channel: ManagedChannel = {
      purpose,
      remoteParticipantId,
      peerGeneration: gen,
      polite,
      pc,
      makingOffer: false,
      pendingNegotiation: false,
      ignoreOffer: false,
      isSettingRemoteAnswerPending: false,
      sdpNegotiationStatus: 'idle',
      pendingCandidates: [],
      remoteStream: new MediaStream(),
      prevStatsSample: null,
      sendersByKind: new Map(),
      iceCandidateErrorCount: 0,
      lastIceCandidateError: null,
      iceRestartAttempts: 0,
      lastIceRestartAtMs: 0,
    };

    pc.onnegotiationneeded = () => {
      void this.trySendOffer(channel);
    };

    pc.onsignalingstatechange = () => {
      if (this.channels.get(purpose) !== channel) return;
      if (pc.signalingState === 'stable') {
        channel.sdpNegotiationStatus = 'stable';
        if (channel.pendingNegotiation && !channel.makingOffer) {
          void this.trySendOffer(channel);
        }
      }
    };

    pc.onicecandidate = ({ candidate }) => {
      if (this.channels.get(purpose) !== channel) return;
      if (!candidate || !this.roomId) return;
      this.callbacks.sendIceCandidate({
        roomId: this.roomId,
        targetParticipantId: channel.remoteParticipantId,
        purpose: channel.purpose,
        peerGeneration: channel.peerGeneration,
        candidate: {
          candidate: candidate.candidate,
          sdpMid: candidate.sdpMid,
          sdpMLineIndex: candidate.sdpMLineIndex,
          usernameFragment: candidate.usernameFragment ?? null,
        },
      });
    };

    pc.onicecandidateerror = (event) => {
      if (this.channels.get(purpose) !== channel) return;
      channel.iceCandidateErrorCount += 1;
      const errCode = event.errorCode ?? 0;
      const errText = event.errorText || 'ICE candidate error';
      channel.lastIceCandidateError = `${errCode}: ${errText}`.slice(0, 120);
    };

    pc.ontrack = ({ track, streams }) => {
      if (this.channels.get(purpose) !== channel) return;
      const incoming = streams[0];
      if (incoming) {
        for (const t of incoming.getTracks()) {
          if (!channel.remoteStream.getTrackById(t.id)) {
            channel.remoteStream.addTrack(t);
          }
        }
      }
      if (!channel.remoteStream.getTrackById(track.id)) {
        channel.remoteStream.addTrack(track);
      }

      track.onended = () => {
        channel.remoteStream.removeTrack(track);
      };

      this.callbacks.onRemoteTrack(purpose, channel.remoteStream, track);
    };

    pc.onconnectionstatechange = () => {
      if (this.channels.get(purpose) !== channel) return;
      this.callbacks.onConnectionStateChange(purpose, pc.connectionState);
      if (pc.connectionState === 'connected') {
        channel.iceRestartAttempts = 0;
      } else if (pc.connectionState === 'failed') {
        void this.maybeAutoRestartIce(channel);
      }
    };

    pc.oniceconnectionstatechange = () => {
      if (this.channels.get(purpose) !== channel) return;
      this.callbacks.onIceConnectionStateChange?.(purpose, pc.iceConnectionState);
      if (
        pc.iceConnectionState === 'connected' ||
        pc.iceConnectionState === 'completed'
      ) {
        channel.iceRestartAttempts = 0;
      } else if (pc.iceConnectionState === 'failed') {
        void this.maybeAutoRestartIce(channel);
      }
    };

    this.channels.set(purpose, channel);

    if (localStream) {
      await this.attachLocalStream(purpose, localStream);
    }

    return pc;
  }

  private async maybeAutoRestartIce(channel: ManagedChannel): Promise<void> {
    if (this.channels.get(channel.purpose) !== channel) return;
    const now = Date.now();
    if (channel.iceRestartAttempts >= MAX_AUTO_ICE_RESTARTS) {
      return;
    }
    if (now - channel.lastIceRestartAtMs < ICE_RESTART_COOLDOWN_MS) {
      return;
    }
    channel.iceRestartAttempts += 1;
    channel.lastIceRestartAtMs = now;
    if (this.callbacks.onNeedFreshIceServers) {
      await this.callbacks.onNeedFreshIceServers().catch(() => undefined);
    }
    await this.restartIce(channel.purpose, true);
  }

  async attachLocalStream(purpose: WebRtcPurpose, stream: MediaStream): Promise<void> {
    const channel = this.channels.get(purpose);
    if (!channel) return;

    const audioTrack = stream.getAudioTracks()[0] ?? null;
    const videoTrack = stream.getVideoTracks()[0] ?? null;

    await Promise.all([
      this.setTrackForKind(channel, 'audio', audioTrack, stream),
      this.setTrackForKind(channel, 'video', videoTrack, stream),
    ]);
  }

  async setTrack(
    purpose: WebRtcPurpose,
    kind: 'audio' | 'video',
    track: MediaStreamTrack | null,
    stream?: MediaStream,
  ): Promise<void> {
    const channel = this.channels.get(purpose);
    if (!channel) return;
    await this.setTrackForKind(channel, kind, track, stream);
  }

  private async setTrackForKind(
    channel: ManagedChannel,
    kind: 'audio' | 'video',
    track: MediaStreamTrack | null,
    stream?: MediaStream,
  ): Promise<void> {
    const existingSender = channel.sendersByKind.get(kind);
    if (existingSender) {
      await existingSender.replaceTrack(track);
      return;
    }

    if (!track) return;

    // Reuse an existing recvonly/inactive transceiver for this media kind if present
    const reusable = channel.pc
      .getTransceivers()
      .find(
        (t) =>
          t.sender.track === null &&
          (t.receiver.track?.kind === kind || t.mid !== null) &&
          t.receiver.track?.kind === kind,
      );

    if (reusable) {
      reusable.direction = 'sendrecv';
      await reusable.sender.replaceTrack(track);
      channel.sendersByKind.set(kind, reusable.sender);
      if (channel.pc.signalingState === 'stable') {
        void this.trySendOffer(channel);
      } else {
        channel.pendingNegotiation = true;
      }
      return;
    }

    const targetStream = stream ?? new MediaStream([track]);
    const sender = channel.pc.addTrack(track, targetStream);
    channel.sendersByKind.set(kind, sender);
  }

  async applyVideoEncodingPreset(
    purpose: WebRtcPurpose,
    preset: StreamingQualityPreset,
    customMaxBitrateBps?: number | null,
  ): Promise<void> {
    const channel = this.channels.get(purpose);
    if (!channel) return;
    const sender = channel.sendersByKind.get('video');
    if (!sender) return;

    const spec = STREAMING_QUALITY_PRESETS[preset];
    const maxBitrate = customMaxBitrateBps ?? spec.maxBitrateBps;

    try {
      const params = sender.getParameters();
      if (!params.encodings || params.encodings.length === 0) {
        params.encodings = [{}];
      }
      const enc = params.encodings[0]!;
      enc.maxBitrate = maxBitrate;
      enc.maxFramerate = spec.maxFramerate;

      const trackHeight = sender.track?.getSettings().height;
      if (spec.maxHeight && trackHeight && trackHeight > spec.maxHeight) {
        enc.scaleResolutionDownBy = Math.max(1, Number((trackHeight / spec.maxHeight).toFixed(2)));
      } else {
        enc.scaleResolutionDownBy = 1;
      }

      params.degradationPreference = 'maintain-framerate';
      await sender.setParameters(params);
    } catch {
      // Some browsers restrict certain encoding parameters dynamically
    }
  }

  async handleRemoteDescription(payload: WebRtcDescriptionPayload): Promise<void> {
    if (!payload.fromParticipantId) return;

    let channel = this.channels.get(payload.purpose);

    if (!channel || payload.peerGeneration > channel.peerGeneration) {
      if (payload.description.type === 'answer') {
        return;
      }
      await this.ensureChannel(
        payload.purpose,
        payload.fromParticipantId,
        payload.peerGeneration,
      );
      channel = this.channels.get(payload.purpose);
    }

    if (!channel || payload.peerGeneration < channel.peerGeneration) {
      return;
    }

    const pc = channel.pc;
    const readyForOffer =
      !channel.makingOffer &&
      (pc.signalingState === 'stable' || channel.isSettingRemoteAnswerPending);
    const offerCollision = payload.description.type === 'offer' && !readyForOffer;

    channel.ignoreOffer = !channel.polite && offerCollision;
    if (channel.ignoreOffer) {
      return;
    }

    try {
      channel.sdpNegotiationStatus = 'negotiating';
      channel.isSettingRemoteAnswerPending = payload.description.type === 'answer';
      await pc.setRemoteDescription(payload.description);
      channel.isSettingRemoteAnswerPending = false;

      // Flush queued ICE candidates now that remoteDescription is set
      while (channel.pendingCandidates.length > 0) {
        const queued = channel.pendingCandidates.shift()!;
        try {
          await pc.addIceCandidate(queued);
        } catch {
          // Ignore invalid/late candidate
        }
      }

      if (payload.description.type === 'offer') {
        await pc.setLocalDescription();
        if (pc.localDescription && this.roomId) {
          this.callbacks.sendDescription({
            roomId: this.roomId,
            targetParticipantId: channel.remoteParticipantId,
            purpose: channel.purpose,
            peerGeneration: channel.peerGeneration,
            description: {
              type: pc.localDescription.type as 'offer' | 'answer',
              sdp: pc.localDescription.sdp,
            },
          });
        }
      }
      if (pc.signalingState === 'stable') {
        channel.sdpNegotiationStatus = 'stable';
      }
    } catch {
      channel.isSettingRemoteAnswerPending = false;
      channel.sdpNegotiationStatus = 'failed';
    }
  }

  async handleRemoteIceCandidate(payload: WebRtcIceCandidatePayload): Promise<void> {
    const channel = this.channels.get(payload.purpose);
    if (!channel || payload.peerGeneration !== channel.peerGeneration) {
      return;
    }

    if (channel.ignoreOffer) return;

    const init: RTCIceCandidateInit = {
      candidate: payload.candidate.candidate,
      sdpMid: payload.candidate.sdpMid,
      sdpMLineIndex: payload.candidate.sdpMLineIndex,
      usernameFragment: payload.candidate.usernameFragment ?? undefined,
    };

    if (!channel.pc.remoteDescription) {
      channel.pendingCandidates.push(init);
      return;
    }

    try {
      await channel.pc.addIceCandidate(init);
    } catch {
      // Ignore candidate mismatch during glare
    }
  }

  async restartIce(purpose: WebRtcPurpose, notifyRemote = true): Promise<void> {
    const channel = this.channels.get(purpose);
    if (!channel || channel.pc.connectionState === 'closed') return;

    if (notifyRemote && this.roomId) {
      this.callbacks.sendRestart({
        roomId: this.roomId,
        targetParticipantId: channel.remoteParticipantId,
        purpose: channel.purpose,
        peerGeneration: channel.peerGeneration,
      });
    }

    try {
      if (typeof channel.pc.restartIce === 'function') {
        channel.pc.restartIce();
      }
      if (!channel.makingOffer && channel.pc.signalingState === 'stable') {
        channel.makingOffer = true;
        channel.sdpNegotiationStatus = 'negotiating';
        const offer = await channel.pc.createOffer({ iceRestart: true });
        await channel.pc.setLocalDescription(offer);
        if (channel.pc.localDescription && this.roomId) {
          this.callbacks.sendDescription({
            roomId: this.roomId,
            targetParticipantId: channel.remoteParticipantId,
            purpose: channel.purpose,
            peerGeneration: channel.peerGeneration,
            description: {
              type: channel.pc.localDescription.type as 'offer' | 'answer',
              sdp: channel.pc.localDescription.sdp,
            },
          });
        }
      }
    } catch {
      channel.sdpNegotiationStatus = 'failed';
    } finally {
      channel.makingOffer = false;
    }
  }

  handleRemoteRestart(payload: WebRtcControlPayload): void {
    const channel = this.channels.get(payload.purpose);
    if (!channel || payload.peerGeneration !== channel.peerGeneration) return;
    if (!channel.polite) {
      void this.restartIce(payload.purpose, false);
    }
  }

  handleRemoteClose(payload: WebRtcControlPayload): void {
    const channel = this.channels.get(payload.purpose);
    if (!channel || payload.peerGeneration < channel.peerGeneration) return;
    this.closeChannel(payload.purpose, false);
  }

  closeChannel(purpose: WebRtcPurpose, notifyRemote = true): void {
    const channel = this.channels.get(purpose);
    if (!channel) return;

    if (notifyRemote && this.roomId) {
      this.callbacks.sendClose({
        roomId: this.roomId,
        targetParticipantId: channel.remoteParticipantId,
        purpose: channel.purpose,
        peerGeneration: channel.peerGeneration,
      });
    }

    this.channels.delete(purpose);
    channel.pc.onnegotiationneeded = null;
    channel.pc.onsignalingstatechange = null;
    channel.pc.onicecandidate = null;
    channel.pc.onicecandidateerror = null;
    channel.pc.ontrack = null;
    channel.pc.onconnectionstatechange = null;
    channel.pc.oniceconnectionstatechange = null;

    for (const track of channel.remoteStream.getTracks()) {
      channel.remoteStream.removeTrack(track);
    }

    try {
      channel.pc.close();
    } catch {
      // Already closed
    }

    this.callbacks.onRemoteStreamCleared(purpose);
    this.callbacks.onConnectionStateChange(purpose, 'closed');
    this.callbacks.onIceConnectionStateChange?.(purpose, 'closed');
  }

  closeAll(): void {
    this.closeChannel('media', false);
    this.closeChannel('communication', false);
  }

  getRemoteStream(purpose: WebRtcPurpose): MediaStream | null {
    return this.channels.get(purpose)?.remoteStream ?? null;
  }

  async collectStats(purpose: WebRtcPurpose): Promise<RtcChannelStats | null> {
    const channel = this.channels.get(purpose);
    if (!channel) return null;

    const report = await channel.pc.getStats();
    const nowMs = performance.now();

    let totalBytesSent = 0;
    let totalBytesReceived = 0;
    let rttMs: number | null = null;
    let availableOutgoingBitrateKbps: number | null = null;
    let candidateType: string | null = null;
    let localCandidateType: string | null = null;
    let remoteCandidateType: string | null = null;
    let isRelayed: boolean | null = null;
    let localCandidateProtocol: string | null = null;
    let videoWidth: number | null = null;
    let videoHeight: number | null = null;
    let framesPerSecond: number | null = null;
    let framesEncoded: number | null = null;
    let framesSent: number | null = null;
    let framesReceived: number | null = null;
    let framesDecoded: number | null = null;
    let framesDropped: number | null = null;
    let jitterMs: number | null = null;
    let packetLossPct: number | null = null;
    let codecName: string | null = null;
    let qualityLimitationReason: string | null = null;

    const codecs = new Map<string, string>();
    const localCandidates = new Map<string, { candidateType?: string; protocol?: string }>();
    const remoteCandidates = new Map<string, { candidateType?: string }>();
    let selectedPairId: string | null = null;

    report.forEach((stat) => {
      if (stat.type === 'codec' && typeof stat.mimeType === 'string') {
        codecs.set(stat.id, stat.mimeType.replace(/^(video|audio)\//, ''));
      } else if (stat.type === 'local-candidate') {
        localCandidates.set(stat.id, {
          candidateType: stat.candidateType,
          protocol: stat.protocol,
        });
      } else if (stat.type === 'remote-candidate') {
        remoteCandidates.set(stat.id, { candidateType: stat.candidateType });
      } else if (stat.type === 'transport' && stat.selectedCandidatePairId) {
        selectedPairId = stat.selectedCandidatePairId;
      }
    });

    report.forEach((stat) => {
      if (
        stat.type === 'candidate-pair' &&
        ((selectedPairId && stat.id === selectedPairId) || (!selectedPairId && stat.nominated))
      ) {
        if (typeof stat.currentRoundTripTime === 'number') {
          rttMs = Math.round(stat.currentRoundTripTime * 1000);
        }
        if (typeof stat.availableOutgoingBitrate === 'number') {
          availableOutgoingBitrateKbps = Math.round(stat.availableOutgoingBitrate / 1000);
        }
        const local = localCandidates.get(stat.localCandidateId);
        const remote = remoteCandidates.get(stat.remoteCandidateId);
        localCandidateType = local?.candidateType ?? null;
        remoteCandidateType = remote?.candidateType ?? null;
        const type = localCandidateType ?? remoteCandidateType ?? null;
        if (type) {
          candidateType = type;
          isRelayed = localCandidateType === 'relay' || remoteCandidateType === 'relay';
        }
        if (local?.protocol) {
          localCandidateProtocol = local.protocol;
        }
      }

      if (stat.type === 'outbound-rtp') {
        if (typeof stat.bytesSent === 'number') totalBytesSent += stat.bytesSent;
        if (stat.kind === 'video') {
          if (typeof stat.frameWidth === 'number') videoWidth = stat.frameWidth;
          if (typeof stat.frameHeight === 'number') videoHeight = stat.frameHeight;
          if (typeof stat.framesPerSecond === 'number') {
            framesPerSecond = Math.round(stat.framesPerSecond);
          }
          if (typeof stat.framesEncoded === 'number') framesEncoded = stat.framesEncoded;
          if (typeof stat.framesSent === 'number') framesSent = stat.framesSent;
          if (typeof stat.qualityLimitationReason === 'string') {
            qualityLimitationReason = stat.qualityLimitationReason;
          }
          if (stat.codecId && codecs.has(stat.codecId)) {
            codecName = codecs.get(stat.codecId) ?? null;
          }
        }
      }

      if (stat.type === 'inbound-rtp') {
        if (typeof stat.bytesReceived === 'number') totalBytesReceived += stat.bytesReceived;
        if (stat.kind === 'video') {
          if (typeof stat.frameWidth === 'number' && !videoWidth) videoWidth = stat.frameWidth;
          if (typeof stat.frameHeight === 'number' && !videoHeight) videoHeight = stat.frameHeight;
          if (typeof stat.framesPerSecond === 'number' && !framesPerSecond) {
            framesPerSecond = Math.round(stat.framesPerSecond);
          }
          if (typeof stat.framesReceived === 'number') framesReceived = stat.framesReceived;
          if (typeof stat.framesDecoded === 'number') framesDecoded = stat.framesDecoded;
          if (typeof stat.framesDropped === 'number') framesDropped = stat.framesDropped;
          if (typeof stat.jitter === 'number') {
            jitterMs = Number((stat.jitter * 1000).toFixed(1));
          }
          if (
            typeof stat.packetsLost === 'number' &&
            typeof stat.packetsReceived === 'number' &&
            stat.packetsReceived + stat.packetsLost > 0
          ) {
            packetLossPct = Number(
              ((stat.packetsLost / (stat.packetsReceived + stat.packetsLost)) * 100).toFixed(2),
            );
          }
          if (!codecName && stat.codecId && codecs.has(stat.codecId)) {
            codecName = codecs.get(stat.codecId) ?? null;
          }
        } else if (stat.kind === 'audio' && jitterMs === null && typeof stat.jitter === 'number') {
          jitterMs = Number((stat.jitter * 1000).toFixed(1));
        }
      }
    });

    let sendBitrateKbps: number | null = null;
    let receiveBitrateKbps: number | null = null;

    if (channel.prevStatsSample) {
      const dtSec = (nowMs - channel.prevStatsSample.timestampMs) / 1000;
      if (dtSec > 0.2) {
        const sentDelta = Math.max(0, totalBytesSent - channel.prevStatsSample.bytesSent);
        const recvDelta = Math.max(0, totalBytesReceived - channel.prevStatsSample.bytesReceived);
        sendBitrateKbps = Math.round((sentDelta * 8) / dtSec / 1000);
        receiveBitrateKbps = Math.round((recvDelta * 8) / dtSec / 1000);
      }
    }

    channel.prevStatsSample = {
      timestampMs: nowMs,
      bytesSent: totalBytesSent,
      bytesReceived: totalBytesReceived,
    };

    const localVideoTrack = channel.sendersByKind.get('video')?.track ?? null;
    const localAudioTrack = channel.sendersByKind.get('audio')?.track ?? null;
    const remoteVideoTrack = channel.remoteStream.getVideoTracks()[0] ?? null;
    const remoteAudioTrack = channel.remoteStream.getAudioTracks()[0] ?? null;
    const iceMeta = summarizeIceServers(this.iceServers);

    return {
      purpose,
      connectionState: channel.pc.connectionState,
      iceConnectionState: channel.pc.iceConnectionState,
      iceGatheringState: channel.pc.iceGatheringState,
      signalingState: channel.pc.signalingState,
      sdpNegotiationStatus: channel.sdpNegotiationStatus,
      iceTransportPolicy: this.iceTransportPolicy,
      hasStunServer: iceMeta.hasStunServer,
      hasTurnServer: iceMeta.hasTurnServer,
      candidateType,
      localCandidateType,
      remoteCandidateType,
      isRelayed,
      localCandidateProtocol,
      iceCandidateErrorCount: channel.iceCandidateErrorCount,
      lastIceCandidateError: channel.lastIceCandidateError,
      iceRestartAttempts: channel.iceRestartAttempts,
      localVideoTrackState: localVideoTrack ? localVideoTrack.readyState : 'none',
      localAudioTrackState: localAudioTrack ? localAudioTrack.readyState : 'none',
      remoteVideoTrackState: remoteVideoTrack ? remoteVideoTrack.readyState : 'none',
      remoteAudioTrackState: remoteAudioTrack ? remoteAudioTrack.readyState : 'none',
      rttMs,
      sendBitrateKbps,
      receiveBitrateKbps,
      availableOutgoingBitrateKbps,
      bytesSent: totalBytesSent,
      bytesReceived: totalBytesReceived,
      videoWidth,
      videoHeight,
      framesPerSecond,
      framesEncoded,
      framesSent,
      framesReceived,
      framesDecoded,
      framesDropped,
      packetLossPct,
      jitterMs,
      codecName,
      qualityLimitationReason,
      updatedAt: Date.now(),
    };
  }
}
