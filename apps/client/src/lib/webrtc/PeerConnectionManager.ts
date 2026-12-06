import {
  STREAMING_QUALITY_PRESETS,
  type IceServerConfig,
  type StreamingQualityPreset,
  type WebRtcControlPayload,
  type WebRtcDescriptionPayload,
  type WebRtcIceCandidatePayload,
  type WebRtcPurpose,
} from '@cinetogether/shared';

export interface RtcChannelStats {
  purpose: WebRtcPurpose;
  connectionState: RTCPeerConnectionState | 'closed';
  iceConnectionState: RTCIceConnectionState | 'closed';
  iceGatheringState: RTCIceGatheringState | 'complete';
  signalingState: RTCSignalingState | 'closed';
  candidateType: string | null;
  isRelayed: boolean | null;
  localCandidateProtocol: string | null;
  localVideoTrackState: MediaStreamTrackState | 'none';
  remoteVideoTrackState: MediaStreamTrackState | 'none';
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
  ignoreOffer: boolean;
  isSettingRemoteAnswerPending: boolean;
  pendingCandidates: RTCIceCandidateInit[];
  remoteStream: MediaStream;
  prevStatsSample: PreviousBytesSample | null;
  sendersByKind: Map<'audio' | 'video', RTCRtpSender>;
}

export interface PeerSignalingCallbacks {
  sendDescription: (payload: WebRtcDescriptionPayload) => void;
  sendIceCandidate: (payload: WebRtcIceCandidatePayload) => void;
  sendRestart: (payload: WebRtcControlPayload) => void;
  sendClose: (payload: WebRtcControlPayload) => void;
  onRemoteTrack: (purpose: WebRtcPurpose, stream: MediaStream, track: MediaStreamTrack) => void;
  onRemoteStreamCleared: (purpose: WebRtcPurpose) => void;
  onConnectionStateChange: (purpose: WebRtcPurpose, state: RTCPeerConnectionState) => void;
}

export class PeerConnectionManager {
  private readonly channels = new Map<WebRtcPurpose, ManagedChannel>();
  private roomId: string | null = null;
  private localParticipantId: string | null = null;
  private iceServers: IceServerConfig[] = [];

  constructor(private readonly callbacks: PeerSignalingCallbacks) {}

  configure(params: {
    roomId: string;
    localParticipantId: string;
    iceServers: IceServerConfig[];
  }): void {
    this.roomId = params.roomId;
    this.localParticipantId = params.localParticipantId;
    this.iceServers = params.iceServers;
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
      iceCandidatePoolSize: 2,
    });

    const channel: ManagedChannel = {
      purpose,
      remoteParticipantId,
      peerGeneration: gen,
      polite,
      pc,
      makingOffer: false,
      ignoreOffer: false,
      isSettingRemoteAnswerPending: false,
      pendingCandidates: [],
      remoteStream: new MediaStream(),
      prevStatsSample: null,
      sendersByKind: new Map(),
    };

    pc.onnegotiationneeded = async () => {
      if (this.channels.get(purpose) !== channel) return;
      try {
        channel.makingOffer = true;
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
      } catch {
        // Ignore transient negotiation errors during teardown
      } finally {
        channel.makingOffer = false;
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
      if (pc.connectionState === 'failed') {
        void this.restartIce(purpose);
      }
    };

    pc.oniceconnectionstatechange = () => {
      if (this.channels.get(purpose) !== channel) return;
      if (pc.iceConnectionState === 'failed') {
        void this.restartIce(purpose);
      }
    };

    this.channels.set(purpose, channel);

    if (localStream) {
      await this.attachLocalStream(purpose, localStream);
    }

    return pc;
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

    if (track) {
      const targetStream = stream ?? new MediaStream([track]);
      const sender = channel.pc.addTrack(track, targetStream);
      channel.sendersByKind.set(kind, sender);
    }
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
        // Stale or unexpected answer without active channel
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
      // Reject stale signaling from old peer generation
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
    } catch {
      channel.isSettingRemoteAnswerPending = false;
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
      // Ignore transient ICE restart errors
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
    channel.pc.onicecandidate = null;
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
        const type = local?.candidateType ?? remote?.candidateType ?? null;
        if (type) {
          candidateType = type;
          isRelayed = type === 'relay' || remote?.candidateType === 'relay';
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
    const remoteVideoTrack = channel.remoteStream.getVideoTracks()[0] ?? null;

    return {
      purpose,
      connectionState: channel.pc.connectionState,
      iceConnectionState: channel.pc.iceConnectionState,
      iceGatheringState: channel.pc.iceGatheringState,
      signalingState: channel.pc.signalingState,
      candidateType,
      isRelayed,
      localCandidateProtocol,
      localVideoTrackState: localVideoTrack ? localVideoTrack.readyState : 'none',
      remoteVideoTrackState: remoteVideoTrack ? remoteVideoTrack.readyState : 'none',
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
