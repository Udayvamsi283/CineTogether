import {
  type AckResponse,
  type ChatMessage,
  type IceConfigurationPayload,
  type LocalMediaMetadata,
  type PlaybackState,
  type RoomPermissions,
  type RoomSessionCredentials,
  type RoomSnapshot,
  type StreamingQualityPreset,
  type ViewingMode,
} from '@cinetogether/shared';
import { checkVideoFileCompatibility } from '@/lib/media/capability';
import { playbackDiagnostics } from '@/lib/diagnostics/playbackDiagnostics';
import {
  computeQuickFileFingerprint,
  getCachedFileHashes,
  setCachedFileHashes,
  startFullFileHashWorker,
  type FullHashController,
} from '@/lib/media/fileVerification';
import { ClockSyncEngine } from '@/lib/synchronization/clockSync';
import {
  LocalMediaService,
  mapMediaErrorToMessage,
  type WebcamQualityTarget,
} from '@/lib/webrtc/LocalMediaService';
import { PeerConnectionManager } from '@/lib/webrtc/PeerConnectionManager';
import { getSocket } from '@/services/socketService';
import { useChatStore } from '@/stores/useChatStore';
import { useDiagnosticsStore } from '@/stores/useDiagnosticsStore';
import { useMediaStore } from '@/stores/useMediaStore';
import { usePlaybackStore } from '@/stores/usePlaybackStore';
import {
  loadStoredSession,
  selectRemoteParticipant,
  useRoomStore,
} from '@/stores/useRoomStore';
import { useUiStore } from '@/stores/useUiStore';

function makeId(prefix = 'cmd'): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

class RoomController {
  readonly clockSync = new ClockSyncEngine(12);
  readonly localMedia = new LocalMediaService();
  readonly peerManager: PeerConnectionManager;

  private listenersBound = false;
  private clockSyncTimer: number | null = null;
  private statsTimer: number | null = null;
  private activeHashController: FullHashController | null = null;
  private remoteCommStream: MediaStream | null = null;
  private remoteMediaStream: MediaStream | null = null;
  private outboundMediaStream: MediaStream | null = null;
  private streamAudioCtx: AudioContext | null = null;
  private streamMonitorGain: GainNode | null = null;
  private streamSourceElement: HTMLVideoElement | null = null;
  private streamSourceNode: MediaElementAudioSourceNode | null = null;
  private streamAudioGraphs = new WeakMap<
    HTMLVideoElement,
    {
      ctx: AudioContext;
      sourceNode: MediaElementAudioSourceNode;
      monitorGain: GainNode;
      remoteDest: MediaStreamAudioDestinationNode;
    }
  >();
  private hashingPausedByPlayback = false;

  private commStreamListeners = new Set<(stream: MediaStream | null) => void>();
  private mediaStreamListeners = new Set<(stream: MediaStream | null) => void>();

  constructor() {
    this.peerManager = new PeerConnectionManager({
      sendDescription: (payload) => {
        getSocket().emit('rtc:description', payload);
      },
      sendIceCandidate: (payload) => {
        getSocket().emit('rtc:ice-candidate', payload);
      },
      sendRestart: (payload) => {
        getSocket().emit('rtc:restart', payload);
      },
      sendClose: (payload) => {
        getSocket().emit('rtc:close', payload);
      },
      onRemoteTrack: (purpose, stream) => {
        if (purpose === 'communication') {
          this.remoteCommStream = stream;
          for (const cb of this.commStreamListeners) cb(stream);
        } else {
          this.remoteMediaStream = stream;
          for (const cb of this.mediaStreamListeners) cb(stream);
        }
      },
      onRemoteStreamCleared: (purpose) => {
        if (purpose === 'communication') {
          this.remoteCommStream = null;
          for (const cb of this.commStreamListeners) cb(null);
        } else {
          this.remoteMediaStream = null;
          for (const cb of this.mediaStreamListeners) cb(null);
        }
      },
      onConnectionStateChange: (purpose, state) => {
        if (purpose === 'communication') {
          useMediaStore.getState().setCommConnectionState(state);
        } else {
          useMediaStore.getState().setMediaConnectionState(state);
          const snap = useRoomStore.getState().snapshot;
          const localId = useRoomStore.getState().participantId;
          const isSharer = snap?.activeStream?.sharerParticipantId === localId;
          if (state === 'connecting') {
            useMediaStore.getState().setStreamStage('connecting');
          } else if (state === 'connected') {
            useMediaStore
              .getState()
              .setStreamStage(isSharer ? 'sending' : 'receiving');
          } else if (state === 'failed') {
            useMediaStore.getState().setStreamStage('failed');
          } else if (state === 'closed') {
            useMediaStore.getState().setStreamStage('idle');
          }
        }
      },
      onIceConnectionStateChange: (purpose, state) => {
        if (purpose === 'communication') {
          useMediaStore.getState().setCommIceState(state);
        } else {
          useMediaStore.getState().setMediaIceState(state);
        }
      },
      onNeedFreshIceServers: async () => {
        await this.refreshIceConfiguration();
      },
    });
  }

  subscribeRemoteCommStream(cb: (stream: MediaStream | null) => void): () => void {
    this.commStreamListeners.add(cb);
    cb(this.remoteCommStream);
    return () => {
      this.commStreamListeners.delete(cb);
    };
  }

  subscribeRemoteMediaStream(cb: (stream: MediaStream | null) => void): () => void {
    this.mediaStreamListeners.add(cb);
    cb(this.remoteMediaStream);
    return () => {
      this.mediaStreamListeners.delete(cb);
    };
  }

  getRemoteCommStream(): MediaStream | null {
    return this.remoteCommStream;
  }

  getRemoteMediaStream(): MediaStream | null {
    return this.remoteMediaStream;
  }

  bindSocketListeners(): void {
    if (this.listenersBound) return;
    this.listenersBound = true;

    const socket = getSocket();

    socket.on('connect', () => {
      const roomStore = useRoomStore.getState();
      roomStore.setConnectionStatus('connected');

      // Attempt automatic session resumption after reconnect
      const stored = loadStoredSession();
      if (stored && !roomStore.snapshot) {
        void this.resumeSession(stored.roomId, stored.participantId, stored.sessionToken);
      } else if (roomStore.roomId && roomStore.participantId && roomStore.sessionToken) {
        void this.resumeSession(
          roomStore.roomId,
          roomStore.participantId,
          roomStore.sessionToken,
        );
      }
      void this.runClockSyncBurst();
    });

    socket.on('disconnect', () => {
      const roomStore = useRoomStore.getState();
      if (roomStore.roomId) {
        roomStore.setConnectionStatus('reconnecting');
        usePlaybackStore.getState().setSyncMetrics({
          syncStatus: 'reconnecting',
          estimatedDriftMs: usePlaybackStore.getState().estimatedDriftMs,
        });
      } else {
        roomStore.setConnectionStatus('disconnected');
      }
    });

    socket.io.on('reconnect_attempt', () => {
      useRoomStore.getState().setConnectionStatus('reconnecting');
    });

    socket.on('room:snapshot', ({ snapshot }) => {
      this.applyRoomSnapshot(snapshot);
    });

    socket.on('room:participant-joined', () => {
      this.ensureCommunicationChannel();
      this.playNotificationChime();
    });

    socket.on('room:participant-left', ({ participantId }) => {
      const remote = selectRemoteParticipant(useRoomStore.getState());
      if (!remote || remote.id === participantId) {
        this.peerManager.closeChannel('media', false);
        this.peerManager.closeChannel('communication', false);
      }
    });

    socket.on('room:host-changed', ({ hostParticipantId }) => {
      const snap = useRoomStore.getState().snapshot;
      if (snap) {
        useRoomStore.getState().updateSnapshot({ ...snap, hostParticipantId });
      }
    });

    socket.on('room:permissions', ({ permissions }) => {
      const snap = useRoomStore.getState().snapshot;
      if (snap) {
        useRoomStore.getState().updateSnapshot({ ...snap, permissions });
      }
    });

    socket.on('room:expired', ({ reason }) => {
      this.cleanupAllResources();
      useRoomStore.getState().setExpiredReason(reason);
      useRoomStore.getState().clearRoom();
    });

    socket.on('media:mode-change', ({ viewingMode, mediaGeneration, playbackState }) => {
      const snap = useRoomStore.getState().snapshot;
      if (snap) {
        useRoomStore.getState().updateSnapshot({
          ...snap,
          viewingMode,
          mediaGeneration,
          playbackState,
          activeStream: null,
        });
      }
      this.handleModeTransitionCleanup(viewingMode);
      usePlaybackStore.getState().setAuthoritativeState(playbackState);
    });

    socket.on('media:stream-start', ({ activeStream }) => {
      const snap = useRoomStore.getState().snapshot;
      if (snap) {
        useRoomStore.getState().updateSnapshot({ ...snap, activeStream });
      }
      const localId = useRoomStore.getState().participantId;
      if (activeStream.sharerParticipantId !== localId) {
        useMediaStore.getState().setStreamStage('negotiating');
        void this.peerManager.ensureChannel(
          'media',
          activeStream.sharerParticipantId,
          activeStream.mediaGeneration,
        );
      }
    });

    socket.on('media:stream-stop', () => {
      this.stopOutboundMediaStreamOnly();
      this.peerManager.closeChannel('media', false);
      useMediaStore.getState().setMediaConnectionState('idle');
      useMediaStore.getState().setStreamStage('idle');
      const snap = useRoomStore.getState().snapshot;
      if (snap) {
        useRoomStore.getState().updateSnapshot({ ...snap, activeStream: null });
      }
    });

    socket.on('playback:state', ({ playbackState }) => {
      const prevAuth = usePlaybackStore.getState().authoritativeState;
      const snap = useRoomStore.getState().snapshot;
      if (snap) {
        useRoomStore.getState().updateSnapshot({ ...snap, playbackState });
      }
      usePlaybackStore.getState().setAuthoritativeState(playbackState);
      if (
        !prevAuth ||
        prevAuth.revision !== playbackState.revision ||
        prevAuth.mediaGeneration !== playbackState.mediaGeneration
      ) {
        playbackDiagnostics.record({
          event: 'incoming_state',
          estimatedServerMs: this.clockSync.estimateServerNow(),
          revision: playbackState.revision,
          mediaGeneration: playbackState.mediaGeneration,
          expectedPosition: playbackState.position,
          reason: `Authoritative revision ${playbackState.revision} (isPlaying=${playbackState.isPlaying})`,
        });
      }
    });

    socket.on('playback:scheduled-action', ({ scheduledAction }) => {
      usePlaybackStore.getState().setScheduledAction(scheduledAction);
    });

    socket.on('playback:guest-request', (req) => {
      usePlaybackStore.getState().setGuestPlaybackRequest({
        ...req,
        receivedAt: Date.now(),
      });
    });

    socket.on('rtc:description', (payload) => {
      void this.peerManager.handleRemoteDescription(payload);
    });

    socket.on('rtc:ice-candidate', (payload) => {
      void this.peerManager.handleRemoteIceCandidate(payload);
    });

    socket.on('rtc:restart', (payload) => {
      this.peerManager.handleRemoteRestart(payload);
    });

    socket.on('rtc:close', (payload) => {
      this.peerManager.handleRemoteClose(payload);
    });

    socket.on('participant:media-state', ({ participantId, mediaState }) => {
      const snap = useRoomStore.getState().snapshot;
      if (!snap) return;
      const updatedParticipants = snap.participants.map((p) =>
        p.id === participantId ? { ...p, mediaState } : p,
      );
      useRoomStore.getState().updateSnapshot({ ...snap, participants: updatedParticipants });

      const localId = useRoomStore.getState().participantId;
      if (participantId !== localId) {
        useMediaStore.getState().setRemoteSpeaking(mediaState.isSpeaking);
      }
    });

    socket.on('chat:message', ({ message }) => {
      const chatVisible = useUiStore.getState().chatOpen;
      useChatStore.getState().appendMessage(message, chatVisible);
      if (
        message.kind === 'user' &&
        message.participantId !== useRoomStore.getState().participantId
      ) {
        this.playNotificationChime();
      }
    });

    socket.on('reaction:send', ({ reaction }) => {
      useChatStore.getState().pushReaction(reaction);
      window.setTimeout(() => {
        useChatStore.getState().pruneReaction(reaction.id);
      }, 3200);
    });
  }

  private applyRoomSnapshot(snapshot: RoomSnapshot): void {
    const roomStore = useRoomStore.getState();
    roomStore.updateSnapshot(snapshot);

    const prevAuth = usePlaybackStore.getState().authoritativeState;
    if (
      !prevAuth ||
      prevAuth.revision !== snapshot.playbackState.revision ||
      prevAuth.mediaGeneration !== snapshot.playbackState.mediaGeneration
    ) {
      usePlaybackStore.getState().setAuthoritativeState(snapshot.playbackState);
    }

    const prevMsgs = useChatStore.getState().messages;
    const lastPrevId = prevMsgs[prevMsgs.length - 1]?.id;
    const lastNextId = snapshot.chatHistory[snapshot.chatHistory.length - 1]?.id;
    if (prevMsgs.length !== snapshot.chatHistory.length || lastPrevId !== lastNextId) {
      useChatStore.getState().setMessages(snapshot.chatHistory);
    }

    const localId = roomStore.participantId;
    const remote = snapshot.participants.find((p) => p.id !== localId && p.connected);
    if (remote) {
      if (useMediaStore.getState().remoteSpeaking !== remote.mediaState.isSpeaking) {
        useMediaStore.getState().setRemoteSpeaking(remote.mediaState.isSpeaking);
      }
      this.ensureCommunicationChannel();
      if (snapshot.activeStream && snapshot.activeStream.sharerParticipantId !== localId) {
        void this.peerManager.ensureChannel(
          'media',
          snapshot.activeStream.sharerParticipantId,
          snapshot.activeStream.mediaGeneration,
        );
      }
    }
  }

  async createRoom(params: {
    displayName: string;
    roomName?: string;
    password?: string;
    maxParticipants?: number;
  }): Promise<RoomSessionCredentials> {
    this.bindSocketListeners();
    const socket = getSocket();
    if (!socket.connected) socket.connect();

    const res = await new Promise<AckResponse<RoomSessionCredentials>>((resolve) => {
      socket.emit('room:create', params, resolve);
    });
    if (!res.ok) {
      throw new Error(res.error.message);
    }
    this.onSessionEstablished(res.data);
    return res.data;
  }

  async joinRoom(params: {
    inviteToken: string;
    displayName: string;
    password?: string;
  }): Promise<RoomSessionCredentials> {
    this.bindSocketListeners();
    const socket = getSocket();
    if (!socket.connected) socket.connect();

    const res = await new Promise<AckResponse<RoomSessionCredentials>>((resolve) => {
      socket.emit('room:join', params, resolve);
    });
    if (!res.ok) {
      throw new Error(res.error.message);
    }
    this.onSessionEstablished(res.data);
    return res.data;
  }

  async resumeSession(
    roomId: string,
    participantId: string,
    sessionToken: string,
  ): Promise<boolean> {
    this.bindSocketListeners();
    const socket = getSocket();
    if (!socket.connected) socket.connect();

    const res = await new Promise<AckResponse<RoomSessionCredentials>>((resolve) => {
      socket.emit('room:resume', { roomId, participantId, sessionToken }, resolve);
    });
    if (!res.ok) {
      useRoomStore.getState().setRoomError(res.error.message);
      useRoomStore.getState().clearRoom();
      return false;
    }
    this.onSessionEstablished(res.data);
    return true;
  }

  private onSessionEstablished(creds: RoomSessionCredentials): void {
    useRoomStore.getState().setSession(creds);
    usePlaybackStore.getState().setAuthoritativeState(creds.snapshot.playbackState);
    useChatStore.getState().setMessages(creds.snapshot.chatHistory);

    this.peerManager.configure({
      roomId: creds.roomId,
      localParticipantId: creds.participantId,
      iceServers: creds.iceServers,
      iceTransportPolicy: useMediaStore.getState().forceTurnRelay ? 'relay' : 'all',
    });

    this.ensureCommunicationChannel();
    this.startBackgroundLoops();
    void this.runClockSyncBurst();
  }

  private ensureCommunicationChannel(): void {
    const roomState = useRoomStore.getState();
    const remote = selectRemoteParticipant(roomState);
    if (!remote || !remote.connected) return;
    this.peerManager.ensureChannel(
      'communication',
      remote.id,
      undefined,
      this.localMedia.getStream(),
    );
  }

  private startBackgroundLoops(): void {
    if (this.clockSyncTimer === null) {
      this.clockSyncTimer = window.setInterval(() => {
        void this.runClockSyncBurst(2);
      }, 15_000);
    }
    if (this.statsTimer === null) {
      this.statsTimer = window.setInterval(() => {
        void this.pollDiagnostics();
      }, 1000);
    }
  }

  async runClockSyncBurst(count = 5): Promise<void> {
    const socket = getSocket();
    if (!socket.connected) return;

    for (let i = 0; i < count; i += 1) {
      const requestId = makeId('sync');
      const clientSendPerfMs = performance.now();
      const clientSendEpochMs = Date.now();

      await new Promise<void>((resolve) => {
        socket.emit(
          'playback:sync-request',
          { requestId, clientSendTime: clientSendEpochMs },
          (res) => {
            const clientReceivePerfMs = performance.now();
            const stats = this.clockSync.recordSample({
              clientSendPerfMs,
              clientReceivePerfMs,
              serverReceiveMs: res.serverReceiveTime,
              serverSendMs: res.serverSendTime,
              clientReceiveEpochMs: Date.now(),
            });
            useDiagnosticsStore.getState().setClockSync(stats);
            resolve();
          },
        );
      });

      if (i < count - 1) {
        await new Promise((r) => window.setTimeout(r, 90));
      }
    }
  }

  private async pollDiagnostics(): Promise<void> {
    const [commStats, mediaStats] = await Promise.all([
      this.peerManager.collectStats('communication'),
      this.peerManager.collectStats('media'),
    ]);
    useDiagnosticsStore.getState().setRtcStats(commStats, mediaStats);
  }

  async leaveRoom(): Promise<void> {
    const socket = getSocket();
    if (socket.connected) {
      await new Promise<void>((resolve) => {
        socket.emit('room:leave', () => resolve());
      });
    }
    this.cleanupAllResources();
    useRoomStore.getState().clearRoom();
    useChatStore.getState().clearChat();
    useDiagnosticsStore.getState().resetDiagnostics();
    useMediaStore.getState().resetMediaStates();
  }

  cleanupAllResources(): void {
    if (this.clockSyncTimer !== null) {
      clearInterval(this.clockSyncTimer);
      this.clockSyncTimer = null;
    }
    if (this.statsTimer !== null) {
      clearInterval(this.statsTimer);
      this.statsTimer = null;
    }
    this.cancelFileHashing();
    this.stopOutboundMediaStreamOnly();
    this.localMedia.dispose();
    this.peerManager.closeAll();
    this.clockSync.reset();
    usePlaybackStore.getState().resetLocalMedia();
  }

  // ---------- Viewing Modes & Permissions ----------

  async changeViewingMode(mode: ViewingMode): Promise<void> {
    const socket = getSocket();
    const res = await new Promise<
      AckResponse<{ viewingMode: ViewingMode; mediaGeneration: number }>
    >((resolve) => {
      socket.emit('media:mode-change', { mode }, resolve);
    });
    if (!res.ok) {
      throw new Error(res.error.message);
    }
    this.handleModeTransitionCleanup(mode);
  }

  private handleModeTransitionCleanup(newMode: ViewingMode): void {
    this.cancelFileHashing();
    this.stopOutboundMediaStreamOnly();
    this.peerManager.closeChannel('media', true);
    useMediaStore.getState().setMediaConnectionState('idle');
    useMediaStore.getState().setStreamStage('idle');
    useMediaStore.getState().setScreenShareAudioWarning(null);
    usePlaybackStore.getState().resetLocalMedia();

    const snap = useRoomStore.getState().snapshot;
    if (snap && newMode === 'synchronized_local') {
      getSocket().emit('media:readiness', {
        mediaGeneration: snap.mediaGeneration,
        readiness: 'waiting_for_file',
      });
    }
  }

  async updatePermissions(patch: Partial<RoomPermissions>): Promise<void> {
    const res = await new Promise<AckResponse<RoomPermissions>>((resolve) => {
      getSocket().emit('room:permissions', patch, resolve);
    });
    if (!res.ok) throw new Error(res.error.message);
  }

  async regenerateInvite(): Promise<string> {
    const res = await new Promise<AckResponse<{ inviteToken: string }>>((resolve) => {
      getSocket().emit('room:regenerate-invite', resolve);
    });
    if (!res.ok) throw new Error(res.error.message);
    useRoomStore.getState().setInviteToken(res.data.inviteToken);
    return res.data.inviteToken;
  }

  async transferHost(targetParticipantId: string): Promise<void> {
    const res = await new Promise<AckResponse<{ hostParticipantId: string }>>((resolve) => {
      getSocket().emit('room:transfer-host', { targetParticipantId }, resolve);
    });
    if (!res.ok) throw new Error(res.error.message);
  }

  // ---------- Synchronized Local File Selection & 2-Stage Verification ----------

  async selectLocalMovieFile(file: File): Promise<void> {
    const snap = useRoomStore.getState().snapshot;
    if (!snap) return;

    this.cancelFileHashing();
    const mediaGen = snap.mediaGeneration;
    const socket = getSocket();

    // Create object URL directly from File without loading bytes into memory
    const objectUrl = URL.createObjectURL(file);
    const compat = checkVideoFileCompatibility(file);

    usePlaybackStore.getState().setLocalMedia({
      file,
      objectUrl,
      metadata: {
        fileName: file.name,
        fileSize: file.size,
        mimeType: file.type || 'video/mp4',
        duration: 0,
        width: 0,
        height: 0,
        codecCompatible: compat.likelySupported,
        compatibilityNote: compat.note,
      },
    });

    socket.emit('media:readiness', {
      mediaGeneration: mediaGen,
      readiness: 'reading_metadata',
    });

    // Probe duration and dimensions using a lightweight hidden video element
    try {
      const probed = await this.probeVideoMetadata(objectUrl);
      const latestSnap = useRoomStore.getState().snapshot;
      if (!latestSnap || latestSnap.mediaGeneration !== mediaGen) return;

      const metadata: LocalMediaMetadata = {
        fileName: file.name,
        fileSize: file.size,
        mimeType: file.type || 'video/mp4',
        duration: probed.duration,
        width: probed.width,
        height: probed.height,
        codecCompatible: true,
        compatibilityNote: compat.note,
      };

      usePlaybackStore.getState().setLocalMedia({ file, objectUrl, metadata });
      socket.emit('media:file-metadata', { mediaGeneration: mediaGen, metadata });
      socket.emit('media:readiness', {
        mediaGeneration: mediaGen,
        readiness: 'verifying_file',
      });

      // Stage 1: Check in-session hash cache first, else compute quick sampled fingerprint
      const cached = getCachedFileHashes(file);
      const quickHash = cached?.quickHash ?? (await computeQuickFileFingerprint(file));
      const cachedFullHash = cached?.fullHash ?? null;

      setCachedFileHashes(file, { quickHash, fullHash: cachedFullHash ?? undefined });

      usePlaybackStore.getState().setLocalHashes({
        quickHash,
        fullHash: cachedFullHash,
        progress: cachedFullHash ? 1 : 0,
        isHashing: !cachedFullHash,
        paused: false,
      });

      socket.emit('media:file-verification', {
        mediaGeneration: mediaGen,
        quickHash,
        fullHash: cachedFullHash,
        fullHashProgress: cachedFullHash ? 1 : 0,
      });

      // Mark participant Ready after Stage 1 so friends don't wait on multi-GB hashing
      socket.emit('media:readiness', {
        mediaGeneration: mediaGen,
        readiness: 'ready',
      });

      // Stage 2: Full SHA-256 verification in Web Worker (paused automatically during active playback)
      if (!cachedFullHash) {
        this.startBackgroundFullHash(file, mediaGen, quickHash);
      }
    } catch (err) {
      const message =
        err instanceof Error
          ? err.message
          : 'This movie format or audio/video codec could not be decoded by your browser. MP4 (H.264 + AAC) is recommended.';
      usePlaybackStore.getState().setPlaybackError(message);
      socket.emit('media:readiness', {
        mediaGeneration: mediaGen,
        readiness: 'error',
        errorMessage: message,
      });
    }
  }

  private probeVideoMetadata(objectUrl: string): Promise<{
    duration: number;
    width: number;
    height: number;
  }> {
    return new Promise((resolve, reject) => {
      const video = document.createElement('video');
      video.preload = 'metadata';
      video.muted = true;

      const cleanup = () => {
        video.onloadedmetadata = null;
        video.onerror = null;
        video.removeAttribute('src');
        video.load();
      };

      const timer = window.setTimeout(() => {
        cleanup();
        reject(new Error('Timed out reading movie metadata.'));
      }, 15_000);

      video.onloadedmetadata = () => {
        window.clearTimeout(timer);
        const duration = Number.isFinite(video.duration) ? video.duration : 0;
        const width = video.videoWidth || 0;
        const height = video.videoHeight || 0;
        cleanup();
        if (width === 0 && height === 0) {
          reject(
            new Error(
              'No decodable video track found. The codec (e.g., HEVC/Dolby) may not be supported by this browser. MP4 with H.264 + AAC is recommended.',
            ),
          );
          return;
        }
        resolve({ duration, width, height });
      };

      video.onerror = () => {
        window.clearTimeout(timer);
        cleanup();
        reject(
          new Error(
            'Browser could not decode this movie file. Try MP4 (H.264 video + AAC audio) for universal playback.',
          ),
        );
      };

      video.src = objectUrl;
    });
  }

  private startBackgroundFullHash(file: File, mediaGen: number, quickHash: string): void {
    this.cancelFileHashing();
    let lastEmittedPct = -1;
    this.hashingPausedByPlayback = false;

    const controller = startFullFileHashWorker(
      file,
      (progress) => {
        usePlaybackStore.getState().setLocalHashes({ progress, isHashing: true });
        const pct = Math.floor(progress * 10); // emit every 10% to keep signaling minimal
        if (pct !== lastEmittedPct) {
          lastEmittedPct = pct;
          getSocket().emit('media:file-verification', {
            mediaGeneration: mediaGen,
            quickHash,
            fullHash: null,
            fullHashProgress: progress,
          });
        }
      },
      (paused) => {
        usePlaybackStore.getState().setLocalHashes({ paused });
      },
    );

    this.activeHashController = controller;

    // Defer hashing immediately if movie is already playing or Native Playback Test is active
    if (
      usePlaybackStore.getState().isLocallyPlaying ||
      usePlaybackStore.getState().nativePlaybackTest
    ) {
      this.hashingPausedByPlayback = true;
      controller.pause();
    }

    void controller.promise
      .then((fullHash) => {
        if (this.activeHashController === controller) {
          this.activeHashController = null;
          this.hashingPausedByPlayback = false;
        }
        const snap = useRoomStore.getState().snapshot;
        if (!snap || snap.mediaGeneration !== mediaGen) return;

        if (fullHash) {
          setCachedFileHashes(file, { quickHash, fullHash });
          usePlaybackStore.getState().setLocalHashes({
            fullHash,
            progress: 1,
            isHashing: false,
            paused: false,
          });
          getSocket().emit('media:file-verification', {
            mediaGeneration: mediaGen,
            quickHash,
            fullHash,
            fullHashProgress: 1,
          });
        } else {
          usePlaybackStore.getState().setLocalHashes({
            progress: 0,
            isHashing: false,
            paused: false,
          });
        }
      })
      .catch(() => {
        if (this.activeHashController === controller) {
          this.activeHashController = null;
          this.hashingPausedByPlayback = false;
        }
        usePlaybackStore.getState().setLocalHashes({ isHashing: false, paused: false });
      });
  }

  pauseFileHashingForPlayback(): void {
    if (this.activeHashController && !this.activeHashController.isPaused()) {
      this.hashingPausedByPlayback = true;
      this.activeHashController.pause();
    }
  }

  resumeFileHashingIfPaused(): void {
    if (
      this.activeHashController &&
      this.hashingPausedByPlayback &&
      !usePlaybackStore.getState().nativePlaybackTest
    ) {
      this.hashingPausedByPlayback = false;
      this.activeHashController.resume();
    }
  }

  cancelFileHashing(): void {
    this.hashingPausedByPlayback = false;
    if (this.activeHashController) {
      this.activeHashController.cancel();
      this.activeHashController = null;
      usePlaybackStore
        .getState()
        .setLocalHashes({ isHashing: false, progress: 0, paused: false });
      const snap = useRoomStore.getState().snapshot;
      if (snap) {
        getSocket().emit('media:file-verification', {
          mediaGeneration: snap.mediaGeneration,
          quickHash: usePlaybackStore.getState().localQuickHash,
          fullHash: null,
          fullHashProgress: 0,
          cancelled: true,
        });
      }
    }
  }

  restartFullHashing(): void {
    const file = usePlaybackStore.getState().localFile;
    const quickHash = usePlaybackStore.getState().localQuickHash;
    const snap = useRoomStore.getState().snapshot;
    if (file && quickHash && snap) {
      this.startBackgroundFullHash(file, snap.mediaGeneration, quickHash);
    }
  }

  async confirmFileMismatch(): Promise<void> {
    const snap = useRoomStore.getState().snapshot;
    if (!snap) return;
    const res = await new Promise<AckResponse>((resolve) => {
      getSocket().emit(
        'media:confirm-mismatch',
        { mediaGeneration: snap.mediaGeneration },
        resolve,
      );
    });
    if (!res.ok) throw new Error(res.error.message);
  }

  // ---------- Authoritative Playback Commands ----------

  async sendPlaybackCommand(params: {
    action: 'play' | 'pause' | 'seek' | 'rate' | 'scheduled_play';
    position?: number;
    playbackRate?: number;
  }): Promise<void> {
    const snap = useRoomStore.getState().snapshot;
    if (!snap) return;
    const rtt = useDiagnosticsStore.getState().clockSync.rttMs ?? undefined;
    playbackDiagnostics.record({
      event: 'outgoing_command',
      estimatedServerMs: this.clockSync.estimateServerNow(),
      mediaGeneration: snap.mediaGeneration,
      expectedPosition: params.position ?? null,
      reason: `Sending ${params.action}${params.position !== undefined ? ` @ ${params.position.toFixed(2)}s` : ''}`,
    });
    const res = await new Promise<AckResponse<{ playbackState: PlaybackState }>>((resolve) => {
      getSocket().emit(
        'playback:command',
        {
          commandId: makeId('pb'),
          mediaGeneration: snap.mediaGeneration,
          action: params.action,
          position: params.position,
          playbackRate: params.playbackRate,
          clientRttMs: rtt,
        },
        resolve,
      );
    });
    if (!res.ok) {
      throw new Error(res.error.message);
    }
  }

  async requestGuestPlaybackChange(
    action: 'play' | 'pause' | 'seek',
    position?: number,
  ): Promise<void> {
    const snap = useRoomStore.getState().snapshot;
    if (!snap) return;
    await new Promise<void>((resolve) => {
      getSocket().emit(
        'playback:request-change',
        { mediaGeneration: snap.mediaGeneration, action, position },
        () => resolve(),
      );
    });
  }

  reportBuffering(isBuffering: boolean): void {
    const snap = useRoomStore.getState().snapshot;
    if (!snap || snap.viewingMode !== 'synchronized_local') return;
    getSocket().emit('media:buffering', {
      mediaGeneration: snap.mediaGeneration,
      isBuffering,
    });
  }

  // ---------- Webcam & Microphone Controls ----------

  async refreshDevices(): Promise<void> {
    const { cameras, microphones } = await this.localMedia.enumerateDevices();
    useMediaStore.getState().setDevices(cameras, microphones);
  }

  async toggleCamera(enable?: boolean): Promise<void> {
    const mediaStore = useMediaStore.getState();
    const next = enable ?? !mediaStore.cameraEnabled;
    mediaStore.setMediaError(null);

    if (!next) {
      this.localMedia.stopVideoTrack();
      await this.peerManager.setTrack('communication', 'video', null);
      mediaStore.setCameraEnabled(false);
      this.emitParticipantMediaState();
      return;
    }

    try {
      const quality: WebcamQualityTarget = useUiStore.getState().webcamQuality;
      const track = await this.localMedia.enableCamera({
        deviceId: mediaStore.selectedCameraId || undefined,
        quality,
        onEnded: () => {
          useMediaStore.getState().setCameraEnabled(false);
          void this.peerManager.setTrack('communication', 'video', null);
          this.emitParticipantMediaState();
        },
      });
      this.ensureCommunicationChannel();
      await this.peerManager.setTrack(
        'communication',
        'video',
        track,
        this.localMedia.getStream(),
      );
      mediaStore.setCameraEnabled(true);
      await this.refreshDevices();
      this.emitParticipantMediaState();
    } catch (err) {
      mediaStore.setMediaError(mapMediaErrorToMessage(err, 'camera'));
      mediaStore.setCameraEnabled(false);
    }
  }

  async switchCameraDevice(deviceId: string): Promise<void> {
    useMediaStore.getState().setSelectedCameraId(deviceId);
    if (useMediaStore.getState().cameraEnabled) {
      await this.toggleCamera(true);
    }
  }

  async updateWebcamQuality(quality: WebcamQualityTarget): Promise<void> {
    useUiStore.getState().setWebcamQuality(quality);
    if (useMediaStore.getState().cameraEnabled) {
      await this.toggleCamera(true);
    }
  }

  async toggleMicrophone(enable?: boolean): Promise<void> {
    const mediaStore = useMediaStore.getState();
    const next = enable ?? !mediaStore.micEnabled;
    mediaStore.setMediaError(null);

    if (!next) {
      this.localMedia.setMicrophoneMuted(true);
      mediaStore.setMicEnabled(false);
      mediaStore.setLocalSpeaking(false);
      this.emitParticipantMediaState();
      return;
    }

    try {
      const existing = this.localMedia.getAudioTrack();
      if (existing && existing.readyState === 'live') {
        this.localMedia.setMicrophoneMuted(false);
        mediaStore.setMicEnabled(true);
        this.emitParticipantMediaState();
        return;
      }

      const track = await this.localMedia.enableMicrophone({
        deviceId: mediaStore.selectedMicrophoneId || undefined,
        onSpeakingChange: (speaking) => {
          useMediaStore.getState().setLocalSpeaking(speaking);
          this.emitParticipantMediaState();
        },
        onEnded: () => {
          useMediaStore.getState().setMicEnabled(false);
          useMediaStore.getState().setLocalSpeaking(false);
          void this.peerManager.setTrack('communication', 'audio', null);
          this.emitParticipantMediaState();
        },
      });
      this.ensureCommunicationChannel();
      await this.peerManager.setTrack(
        'communication',
        'audio',
        track,
        this.localMedia.getStream(),
      );
      mediaStore.setMicEnabled(true);
      await this.refreshDevices();
      this.emitParticipantMediaState();
    } catch (err) {
      mediaStore.setMediaError(mapMediaErrorToMessage(err, 'microphone'));
      mediaStore.setMicEnabled(false);
    }
  }

  async switchMicrophoneDevice(deviceId: string): Promise<void> {
    useMediaStore.getState().setSelectedMicrophoneId(deviceId);
    if (useMediaStore.getState().micEnabled) {
      this.localMedia.stopAudioTrack();
      await this.toggleMicrophone(true);
    }
  }

  private emitParticipantMediaState(): void {
    const socket = getSocket();
    if (!socket.connected || !useRoomStore.getState().roomId) return;
    const m = useMediaStore.getState();
    socket.emit('participant:media-state', {
      cameraEnabled: m.cameraEnabled,
      micEnabled: m.micEnabled,
      isSpeaking: m.localSpeaking,
    });
  }

  // ---------- Local File Streaming (Mode B) ----------

  async startLocalFileStream(
    videoElement: HTMLVideoElement,
    file: File,
    quality: StreamingQualityPreset,
  ): Promise<void> {
    const snap = useRoomStore.getState().snapshot;
    if (!snap) return;

    useMediaStore.getState().setStreamStage('waiting_source');
    this.stopOutboundMediaStreamOnly();

    const objectUrl = URL.createObjectURL(file);
    usePlaybackStore.getState().setLocalMedia({
      file,
      objectUrl,
      metadata: {
        fileName: file.name,
        fileSize: file.size,
        mimeType: file.type || 'video/mp4',
        duration: 0,
        width: 0,
        height: 0,
        codecCompatible: true,
      },
    });

    videoElement.src = objectUrl;
    await new Promise<void>((resolve, reject) => {
      const cleanup = () => {
        videoElement.removeEventListener('canplay', onReady);
        videoElement.removeEventListener('loadeddata', onReady);
        videoElement.removeEventListener('error', onErr);
      };
      const onReady = () => {
        cleanup();
        resolve();
      };
      const onErr = () => {
        cleanup();
        reject(
          new Error(
            'Could not decode selected movie file for streaming. MP4 (H.264 + AAC) is recommended.',
          ),
        );
      };
      videoElement.addEventListener('canplay', onReady);
      videoElement.addEventListener('loadeddata', onReady);
      videoElement.addEventListener('error', onErr);
    });

    if (videoElement.videoWidth === 0 || videoElement.videoHeight === 0) {
      throw new Error(
        'Selected file has no decodable video track. Try converting to MP4 (H.264 + AAC) or use Screen Share.',
      );
    }

    const captureCapable = videoElement as HTMLVideoElement & {
      captureStream?: () => MediaStream;
      mozCaptureStream?: () => MediaStream;
    };
    const captureFn = captureCapable.captureStream ?? captureCapable.mozCaptureStream;
    if (typeof captureFn !== 'function') {
      useMediaStore.getState().setStreamStage('failed');
      throw new Error(
        'HTMLMediaElement.captureStream() is not supported in this browser. Use Screen Sharing (browser tab) as a fallback.',
      );
    }

    useMediaStore.getState().setStreamStage('capturing');

    // Start playing source element FIRST so Chromium produces live video frames before captureStream()
    try {
      await videoElement.play();
    } catch {
      usePlaybackStore.getState().setAutoplayBlocked(true);
    }

    const captured = captureFn.call(videoElement);
    // Wait briefly for captureStream() to attach video track if asynchronous
    let videoTrack = captured.getVideoTracks()[0] ?? null;
    if (!videoTrack) {
      videoTrack = await new Promise<MediaStreamTrack | null>((resolve) => {
        const timer = window.setTimeout(() => {
          captured.removeEventListener('addtrack', onAddTrack);
          resolve(captured.getVideoTracks()[0] ?? null);
        }, 1500);
        const onAddTrack = (e: MediaStreamTrackEvent) => {
          if (e.track.kind === 'video') {
            window.clearTimeout(timer);
            captured.removeEventListener('addtrack', onAddTrack);
            resolve(e.track);
          }
        };
        captured.addEventListener('addtrack', onAddTrack);
      });
    }

    if (!videoTrack || videoTrack.readyState !== 'live') {
      useMediaStore.getState().setStreamStage('failed');
      throw new Error(
        'Failed to capture an active video track from the local player. Try Screen Sharing a browser tab instead.',
      );
    }

    const outgoing = new MediaStream();
    outgoing.addTrack(videoTrack);

    // Separate outgoing movie audio from host monitoring volume using a reusable Web Audio graph
    let hasAudio = captured.getAudioTracks().length > 0;
    try {
      const AudioCtx = window.AudioContext;
      if (AudioCtx) {
        let graph = this.streamAudioGraphs.get(videoElement);
        if (!graph) {
          const ctx = new AudioCtx();
          const sourceNode = ctx.createMediaElementSource(videoElement);
          const remoteDest = ctx.createMediaStreamDestination();
          const monitorGain = ctx.createGain();
          sourceNode.connect(remoteDest);
          sourceNode.connect(monitorGain);
          monitorGain.connect(ctx.destination);
          graph = { ctx, sourceNode, monitorGain, remoteDest };
          this.streamAudioGraphs.set(videoElement, graph);
        }

        if (graph.ctx.state === 'suspended') {
          await graph.ctx.resume();
        }

        const ui = useUiStore.getState();
        graph.monitorGain.gain.value = ui.movieMuted ? 0 : ui.movieVolume;

        this.streamAudioCtx = graph.ctx;
        this.streamSourceNode = graph.sourceNode;
        this.streamMonitorGain = graph.monitorGain;
        this.streamSourceElement = videoElement;

        const routedAudioTrack = graph.remoteDest.stream.getAudioTracks()[0];
        if (routedAudioTrack) {
          outgoing.addTrack(routedAudioTrack);
          hasAudio = true;
        }
      }
    } catch {
      const directAudio = captured.getAudioTracks()[0];
      if (directAudio) {
        outgoing.addTrack(directAudio);
        hasAudio = true;
      }
    }

    this.outboundMediaStream = outgoing;
    useMediaStore.getState().setStreamStage('negotiating');

    const res = await new Promise<AckResponse<{ activeStream: RoomSnapshot['activeStream'] }>>(
      (resolve) => {
        getSocket().emit(
          'media:stream-start',
          {
            mediaGeneration: snap.mediaGeneration,
            mode: 'local_stream',
            quality,
            hasAudio,
            title: file.name,
          },
          resolve,
        );
      },
    );

    if (!res.ok || !res.data.activeStream) {
      this.stopOutboundMediaStreamOnly();
      useMediaStore.getState().setStreamStage('failed');
      throw new Error(res.ok ? 'Failed to register stream.' : res.error.message);
    }

    const remote = selectRemoteParticipant(useRoomStore.getState());
    if (remote && remote.connected) {
      await this.peerManager.ensureChannel(
        'media',
        remote.id,
        res.data.activeStream.mediaGeneration,
        outgoing,
      );
      await this.applyMediaStreamQuality(quality);
    }
  }

  updateStreamMonitorVolume(volume: number, muted: boolean): void {
    if (this.streamMonitorGain && this.streamAudioCtx) {
      this.streamMonitorGain.gain.setTargetAtTime(
        muted ? 0 : volume,
        this.streamAudioCtx.currentTime,
        0.03,
      );
    }
  }

  async applyMediaStreamQuality(quality: StreamingQualityPreset): Promise<void> {
    const customMbps = useUiStore.getState().customStreamBitrateMbps;
    const customBps = customMbps ? Math.round(customMbps * 1_000_000) : null;
    await this.peerManager.applyVideoEncodingPreset('media', quality, customBps);
  }

  // ---------- Screen Sharing (Mode C) ----------

  async startScreenShare(quality: StreamingQualityPreset): Promise<void> {
    const snap = useRoomStore.getState().snapshot;
    if (!snap) return;

    if (!navigator.mediaDevices?.getDisplayMedia) {
      throw new Error('Screen sharing (getDisplayMedia) is not supported in this browser.');
    }

    // Invoke getDisplayMedia immediately while transient user activation is active,
    // using minimal standards-compliant constraints so tabs, windows, and screens remain selectable.
    const stream = await navigator.mediaDevices.getDisplayMedia({
      video: true,
      audio: true,
    });

    if (useRoomStore.getState().snapshot?.viewingMode !== 'screen_share') {
      try {
        await this.changeViewingMode('screen_share');
      } catch (err) {
        for (const t of stream.getTracks()) t.stop();
        throw err;
      }
    }

    const latestSnap = useRoomStore.getState().snapshot;
    if (!latestSnap) {
      for (const t of stream.getTracks()) t.stop();
      return;
    }

    this.stopOutboundMediaStreamOnly();
    this.outboundMediaStream = stream;
    useMediaStore.getState().setStreamStage('capturing');

    const videoTrack = stream.getVideoTracks()[0];
    const hasAudio = stream.getAudioTracks().length > 0;

    if (!hasAudio) {
      useMediaStore
        .getState()
        .setScreenShareAudioWarning(
          'No audio track was captured. To share movie audio, select a Browser Tab and enable "Share tab audio", or share Entire Screen with system audio if supported.',
        );
    } else {
      useMediaStore.getState().setScreenShareAudioWarning(null);
    }

    const label = videoTrack?.label || 'Shared Screen';

    if (videoTrack) {
      videoTrack.onended = () => {
        void this.stopActiveStream('Screen sharing ended from browser controls.');
      };
    }

    useMediaStore.getState().setStreamStage('negotiating');
    const res = await new Promise<AckResponse<{ activeStream: RoomSnapshot['activeStream'] }>>(
      (resolve) => {
        getSocket().emit(
          'media:stream-start',
          {
            mediaGeneration: latestSnap.mediaGeneration,
            mode: 'screen_share',
            quality,
            hasAudio,
            title: label,
          },
          resolve,
        );
      },
    );

    if (!res.ok || !res.data.activeStream) {
      this.stopOutboundMediaStreamOnly();
      useMediaStore.getState().setStreamStage('failed');
      throw new Error(res.ok ? 'Failed to start screen share.' : res.error.message);
    }

    const remote = selectRemoteParticipant(useRoomStore.getState());
    if (remote && remote.connected) {
      await this.peerManager.ensureChannel(
        'media',
        remote.id,
        res.data.activeStream.mediaGeneration,
        stream,
      );
      await this.applyMediaStreamQuality(quality);
    }
  }

  getOutboundMediaStream(): MediaStream | null {
    return this.outboundMediaStream;
  }

  async stopActiveStream(reason?: string): Promise<void> {
    const snap = useRoomStore.getState().snapshot;
    this.stopOutboundMediaStreamOnly();
    this.peerManager.closeChannel('media', true);
    useMediaStore.getState().setMediaConnectionState('idle');
    useMediaStore.getState().setStreamStage('idle');
    useMediaStore.getState().setScreenShareAudioWarning(null);

    if (snap && snap.activeStream) {
      await new Promise<void>((resolve) => {
        getSocket().emit(
          'media:stream-stop',
          { mediaGeneration: snap.mediaGeneration, reason },
          () => resolve(),
        );
      });
    }
  }

  private stopOutboundMediaStreamOnly(): void {
    if (this.outboundMediaStream) {
      for (const track of this.outboundMediaStream.getTracks()) {
        track.onended = null;
        track.stop();
      }
      this.outboundMediaStream = null;
    }

    // Keep cached MediaElementAudioSourceNode alive per element so Replace Movie works cleanly;
    // simply mute monitor gain if needed when stopping.
    this.streamSourceNode = null;
    this.streamMonitorGain = null;
    this.streamSourceElement = null;
    this.streamAudioCtx = null;
  }

  hasBoundStreamAudioFor(el: HTMLVideoElement): boolean {
    return this.streamSourceElement === el && this.streamSourceNode !== null;
  }

  // ---------- Chat & Reactions ----------

  async sendChatMessage(text: string): Promise<void> {
    const trimmed = text.trim();
    if (!trimmed) return;
    const res = await new Promise<AckResponse<{ message: ChatMessage }>>((resolve) => {
      getSocket().emit(
        'chat:send',
        { clientMessageId: makeId('msg'), text: trimmed },
        resolve,
      );
    });
    if (!res.ok) throw new Error(res.error.message);
  }

  sendReaction(emoji: '🍿' | '❤️' | '😂' | '😮' | '👏' | '🔥'): void {
    getSocket().emit('reaction:send', { emoji });
  }

  async refreshIceConfiguration(): Promise<boolean> {
    const socket = getSocket();
    const roomState = useRoomStore.getState();
    if (!socket.connected || !roomState.roomId || !roomState.participantId) {
      return false;
    }

    const res = await new Promise<AckResponse<IceConfigurationPayload>>((resolve) => {
      socket.emit('rtc:refresh-ice', resolve);
    });

    if (!res.ok) {
      return false;
    }

    useRoomStore.getState().setIceConfig({
      iceServers: res.data.iceServers,
      turnConfigured: res.data.turnConfigured,
      turnProvider: res.data.turnProvider,
      iceWarning: res.data.iceWarning,
    });

    this.peerManager.updateIceConfiguration({
      iceServers: res.data.iceServers,
    });
    return true;
  }

  async setForceTurnRelay(enabled: boolean): Promise<void> {
    const mediaStore = useMediaStore.getState();
    if (enabled && !useRoomStore.getState().turnConfigured) {
      await this.refreshIceConfiguration();
    }

    mediaStore.setForceTurnRelay(enabled);
    const nextPolicy: RTCIceTransportPolicy = enabled ? 'relay' : 'all';
    this.peerManager.updateIceConfiguration({
      iceTransportPolicy: nextPolicy,
    });

    await this.reconnectMedia();
  }

  async reconnectMedia(): Promise<void> {
    await this.refreshIceConfiguration().catch(() => false);
    const remote = selectRemoteParticipant(useRoomStore.getState());
    if (!remote || !remote.connected) return;

    await this.peerManager.restartIce('communication');
    if (useRoomStore.getState().snapshot?.activeStream) {
      await this.peerManager.restartIce('media');
    }
  }

  private playNotificationChime(): void {
    const vol = useUiStore.getState().notificationVolume;
    if (vol <= 0.01 || typeof AudioContext === 'undefined') return;
    try {
      const ctx = new AudioContext();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(587.33, ctx.currentTime);
      osc.frequency.exponentialRampToValueAtTime(880, ctx.currentTime + 0.09);
      gain.gain.setValueAtTime(vol * 0.08, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.18);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.19);
      osc.onended = () => {
        void ctx.close().catch(() => undefined);
      };
    } catch {
      // Autoplay policy may block before user gesture; safe to ignore
    }
  }
}

export const roomController = new RoomController();
