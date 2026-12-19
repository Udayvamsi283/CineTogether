import React, { useEffect, useRef, useState } from 'react';
import {
  Activity,
  Check,
  Copy,
  Film,
  LogOut,
  Maximize,
  MessageSquare,
  Mic,
  MicOff,
  Minimize,
  MonitorUp,
  Settings,
  Tv2,
  Users,
  Video,
  VideoOff,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { VIEWING_MODE_LABELS, type ViewingMode } from '@cinetogether/shared';
import { ChatSidebar } from '@/components/chat/ChatSidebar';
import { BrandLogo } from '@/components/common/BrandLogo';
import { MoviePlayer } from '@/components/player/MoviePlayer';
import { DiagnosticsDrawer } from '@/components/room/DiagnosticsDrawer';
import { SettingsModal } from '@/components/settings/SettingsModal';
import { WebcamBubbleLayer } from '@/components/webcam/WebcamBubbleLayer';
import { detectBrowserCapabilities } from '@/lib/media/capability';
import { roomController } from '@/services/roomController';
import { useChatStore } from '@/stores/useChatStore';
import { useMediaStore } from '@/stores/useMediaStore';
import { usePlaybackStore } from '@/stores/usePlaybackStore';
import { useRoomStore } from '@/stores/useRoomStore';
import { useUiStore } from '@/stores/useUiStore';

export const RoomPage: React.FC = () => {
  const theatreRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const toolbarFileInputRef = useRef<HTMLInputElement>(null);

  const [isFullscreen, setIsFullscreen] = useState(false);
  const [copiedInvite, setCopiedInvite] = useState(false);
  const [toolbarError, setToolbarError] = useState<string | null>(null);

  const snapshot = useRoomStore((s) => s.snapshot);
  const participantId = useRoomStore((s) => s.participantId);
  const inviteToken = useRoomStore((s) => s.inviteToken);
  const connectionStatus = useRoomStore((s) => s.connectionStatus);
  const turnConfigured = useRoomStore((s) => s.turnConfigured);

  const cameraEnabled = useMediaStore((s) => s.cameraEnabled);
  const micEnabled = useMediaStore((s) => s.micEnabled);
  const mediaError = useMediaStore((s) => s.mediaError);
  const commConnectionState = useMediaStore((s) => s.commConnectionState);
  const mediaConnectionState = useMediaStore((s) => s.mediaConnectionState);
  const commIceState = useMediaStore((s) => s.commIceState);
  const mediaIceState = useMediaStore((s) => s.mediaIceState);

  const unreadCount = useChatStore((s) => s.unreadCount);
  const reactions = useChatStore((s) => s.reactions);

  const chatOpen = useUiStore((s) => s.chatOpen);
  const diagnosticsOpen = useUiStore((s) => s.diagnosticsOpen);
  const theatreMode = useUiStore((s) => s.theatreMode);
  const setChatOpen = useUiStore((s) => s.setChatOpen);
  const setDiagnosticsOpen = useUiStore((s) => s.setDiagnosticsOpen);
  const setSettingsOpen = useUiStore((s) => s.setSettingsOpen);
  const setTheatreMode = useUiStore((s) => s.setTheatreMode);

  const caps = detectBrowserCapabilities();
  const webrtcFailed =
    commConnectionState === 'failed' ||
    commIceState === 'failed' ||
    mediaConnectionState === 'failed' ||
    mediaIceState === 'failed';
  const webrtcConnecting =
    !webrtcFailed &&
    (commConnectionState === 'connecting' ||
      commIceState === 'checking' ||
      mediaConnectionState === 'connecting' ||
      mediaIceState === 'checking');

  useEffect(() => {
    const onFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  const toggleFullscreen = async () => {
    const el = theatreRef.current;
    if (!el) return;
    if (!document.fullscreenElement) {
      await el.requestFullscreen().catch(() => undefined);
    } else {
      await document.exitFullscreen().catch(() => undefined);
    }
  };

  // Global theatre keyboard shortcuts (suppressed inside editable controls)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (useUiStore.getState().settingsOpen) return;

      const snap = useRoomStore.getState().snapshot;
      const pid = useRoomStore.getState().participantId;
      const isNativeTest = usePlaybackStore.getState().nativePlaybackTest;
      if (isNativeTest) return;
      const isHostNow = snap?.hostParticipantId === pid;
      const canControl =
        snap?.viewingMode === 'synchronized_local'
          ? isHostNow || Boolean(snap.permissions.sharedPlaybackControls)
          : snap?.viewingMode === 'local_stream' && isHostNow;

      const video = videoRef.current;
      const key = e.key.toLowerCase();

      if (e.code === 'Space') {
        if (!canControl) return;
        e.preventDefault();
        if (snap?.viewingMode === 'local_stream' && video) {
          if (video.paused) void video.play();
          else video.pause();
        } else {
          const playing = usePlaybackStore.getState().authoritativeState?.isPlaying;
          void roomController.sendPlaybackCommand({
            action: playing ? 'pause' : 'play',
            position: video?.currentTime ?? 0,
          });
        }
      } else if (e.key === 'ArrowLeft') {
        if (!canControl || !video) return;
        e.preventDefault();
        const next = Math.max(0, video.currentTime - 10);
        if (snap?.viewingMode === 'local_stream') video.currentTime = next;
        else void roomController.sendPlaybackCommand({ action: 'seek', position: next });
      } else if (e.key === 'ArrowRight') {
        if (!canControl || !video) return;
        e.preventDefault();
        const maxDur = Number.isFinite(video.duration) ? video.duration : video.currentTime + 10;
        const next = Math.min(maxDur, video.currentTime + 10);
        if (snap?.viewingMode === 'local_stream') video.currentTime = next;
        else void roomController.sendPlaybackCommand({ action: 'seek', position: next });
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        const ui = useUiStore.getState();
        ui.setMovieMuted(false);
        ui.setMovieVolume(Math.min(1, ui.movieVolume + 0.08));
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        const ui = useUiStore.getState();
        ui.setMovieVolume(Math.max(0, ui.movieVolume - 0.08));
      } else if (key === 'f') {
        e.preventDefault();
        void toggleFullscreen();
      } else if (key === 'm') {
        e.preventDefault();
        const ui = useUiStore.getState();
        ui.setMovieMuted(!ui.movieMuted);
      } else if (key === 'c') {
        e.preventDefault();
        void roomController.toggleCamera();
      } else if (key === 'v') {
        e.preventDefault();
        void roomController.toggleMicrophone();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  if (!snapshot) return null;

  const isHost = snapshot.hostParticipantId === participantId;
  const connectedCount = snapshot.participants.filter((p) => p.connected).length;
  const inviteUrl = inviteToken
    ? `${window.location.origin}/?invite=${encodeURIComponent(inviteToken)}`
    : null;

  const handleCopyInvite = async () => {
    if (!inviteUrl) return;
    try {
      await navigator.clipboard.writeText(inviteUrl);
      setCopiedInvite(true);
      window.setTimeout(() => setCopiedInvite(false), 2000);
    } catch {
      setToolbarError('Could not access clipboard. Copy invite token from URL or settings.');
    }
  };

  const handleModeChange = async (mode: ViewingMode) => {
    setToolbarError(null);
    try {
      await roomController.changeViewingMode(mode);
    } catch (err) {
      setToolbarError(err instanceof Error ? err.message : 'Failed to change viewing mode.');
    }
  };

  const handleToolbarFilePick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setToolbarError(null);
    if (snapshot.viewingMode === 'local_stream' && isHost && videoRef.current) {
      try {
        await roomController.startLocalFileStream(
          videoRef.current,
          file,
          useUiStore.getState().preferredStreamQuality,
        );
      } catch (err) {
        setToolbarError(err instanceof Error ? err.message : 'Failed to stream local file.');
      }
    } else {
      await roomController.selectLocalMovieFile(file);
    }
  };

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-[#07070b] text-zinc-100">
      <input
        ref={toolbarFileInputRef}
        type="file"
        accept="video/*,.mkv,.mp4,.webm,.mov"
        onChange={handleToolbarFilePick}
        className="hidden"
      />

      {/* Top Navigation Bar */}
      {!theatreMode && (
        <header className="flex h-13 shrink-0 items-center justify-between gap-3 border-b border-white/8 bg-[#0c0c13] px-4">
          <div className="flex min-w-0 items-center gap-3">
            <BrandLogo size="sm" showWordmark={false} />
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h1 className="truncate text-sm font-semibold text-zinc-100">
                  {snapshot.roomName}
                </h1>
                <span className="hidden rounded-full border border-violet-500/30 bg-violet-500/15 px-2 py-0.5 text-[10px] font-medium text-violet-300 sm:inline-block">
                  {VIEWING_MODE_LABELS[snapshot.viewingMode]}
                </span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <span
              className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-white/4 px-2.5 py-1 text-[11px] text-zinc-300"
              title="Connected participants"
            >
              <Users className="h-3.5 w-3.5 text-violet-400" aria-hidden="true" />
              {connectedCount}/{snapshot.maxParticipants}
            </span>

            <span
              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] ${
                connectionStatus !== 'connected'
                  ? 'border-amber-500/30 bg-amber-500/15 text-amber-300'
                  : webrtcFailed
                    ? 'border-rose-500/35 bg-rose-500/15 text-rose-200'
                    : webrtcConnecting && connectedCount > 1
                      ? 'border-amber-500/25 bg-amber-500/10 text-amber-200'
                      : 'border-emerald-500/25 bg-emerald-500/10 text-emerald-300'
              }`}
              title={`Signaling: ${connectionStatus} | Webcam ICE: ${commIceState} | Stream ICE: ${mediaIceState}`}
            >
              {connectionStatus !== 'connected' ? (
                <>
                  <WifiOff className="h-3 w-3" aria-hidden="true" />
                  <span className="hidden md:inline">Reconnecting...</span>
                </>
              ) : webrtcFailed ? (
                <>
                  <WifiOff className="h-3 w-3" aria-hidden="true" />
                  <span className="hidden md:inline">WebRTC Failed</span>
                </>
              ) : webrtcConnecting && connectedCount > 1 ? (
                <>
                  <Wifi className="h-3 w-3" aria-hidden="true" />
                  <span className="hidden md:inline">Connecting Media...</span>
                </>
              ) : (
                <>
                  <Wifi className="h-3 w-3" aria-hidden="true" />
                  <span className="hidden md:inline">Connected</span>
                </>
              )}
            </span>

            {inviteUrl && (
              <button
                type="button"
                onClick={() => void handleCopyInvite()}
                data-testid="copy-invite-button"
                className="inline-flex items-center gap-1.5 rounded-xl border border-violet-500/35 bg-violet-600/20 px-3 py-1.5 text-xs font-medium text-violet-200 transition hover:bg-violet-600/35"
              >
                {copiedInvite ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-emerald-300" aria-hidden="true" />
                    Copied!
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                    <span className="hidden sm:inline">Copy Invite</span>
                  </>
                )}
              </button>
            )}

            <button
              type="button"
              onClick={() => setDiagnosticsOpen(!diagnosticsOpen)}
              aria-label="Toggle connection diagnostics"
              title="Connection Diagnostics"
              className={`inline-flex h-8 w-8 items-center justify-center rounded-xl border transition ${
                diagnosticsOpen
                  ? 'border-violet-500/50 bg-violet-600/25 text-violet-200'
                  : 'border-white/10 text-zinc-300 hover:bg-white/8'
              }`}
            >
              <Activity className="h-4 w-4" aria-hidden="true" />
            </button>

            <button
              type="button"
              onClick={() => setSettingsOpen(true)}
              aria-label="Open settings"
              title="Settings"
              className="inline-flex h-8 w-8 items-center justify-center rounded-xl border border-white/10 text-zinc-300 transition hover:bg-white/8"
            >
              <Settings className="h-4 w-4" aria-hidden="true" />
            </button>

            <button
              type="button"
              onClick={() => void roomController.leaveRoom()}
              aria-label="Leave room"
              title="Leave Room"
              className="inline-flex items-center gap-1.5 rounded-xl border border-rose-500/30 bg-rose-500/12 px-2.5 py-1.5 text-xs font-medium text-rose-200 transition hover:bg-rose-500/25"
            >
              <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="hidden lg:inline">Leave</span>
            </button>
          </div>
        </header>
      )}

      {/* Main Content Area: Theatre Stage + Optional Sidebars */}
      <main className="flex min-h-0 flex-1 overflow-hidden">
        {/* Theatre Wrapper (Fullscreen Target so floating webcam bubbles remain visible) */}
        <div
          ref={theatreRef}
          className="relative flex min-w-0 flex-1 flex-col bg-black"
        >
          {theatreMode && (
            <button
              type="button"
              onClick={() => setTheatreMode(false)}
              className="absolute left-3 top-3 z-40 rounded-full border border-white/15 bg-black/65 px-3 py-1 text-[11px] text-zinc-200 backdrop-blur-md hover:bg-black/85"
            >
              Exit Theatre Mode
            </button>
          )}

          <MoviePlayer
            videoRef={videoRef}
            theatreRef={theatreRef}
            isFullscreen={isFullscreen}
            onToggleFullscreen={() => void toggleFullscreen()}
          />

          {/* Floating Draggable & Resizable Circular Webcam Bubbles */}
          <WebcamBubbleLayer containerRef={theatreRef} />

          {/* Floating Reaction Bursts */}
          <div className="pointer-events-none absolute bottom-20 left-6 z-30 flex flex-col gap-1.5">
            <AnimatePresence>
              {reactions.map((r) => (
                <motion.div
                  key={r.id}
                  initial={{ opacity: 0, y: 12, scale: 0.85 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: -24 }}
                  transition={{ duration: 0.25 }}
                  className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-black/70 px-3 py-1 text-xs text-zinc-100 backdrop-blur-md"
                >
                  <span className="text-base">{r.emoji}</span>
                  <span className="text-[11px] text-zinc-300">{r.displayName}</span>
                </motion.div>
              ))}
            </AnimatePresence>
          </div>

          {/* WebRTC cross-network connectivity failure banner */}
          {webrtcFailed && connectedCount > 1 && (
            <div
              role="alert"
              className="absolute left-1/2 top-14 z-40 flex max-w-xl -translate-x-1/2 flex-wrap items-center gap-2 rounded-xl border border-amber-500/40 bg-[#1a140b]/95 px-4 py-2 text-xs text-amber-200 shadow-2xl backdrop-blur-md"
            >
              <span>
                {turnConfigured
                  ? 'Peer-to-peer WebRTC media connection failed. Try refreshing TURN credentials and reconnecting.'
                  : 'Direct WebRTC media connection failed between networks. Configure Metered Open Relay or Coturn TURN on the server.'}
              </span>
              <button
                type="button"
                onClick={() => void roomController.reconnectMedia()}
                className="rounded-lg bg-amber-500/25 px-2.5 py-1 text-[11px] font-semibold text-amber-100 hover:bg-amber-500/40"
              >
                Reconnect Media
              </button>
              <button
                type="button"
                onClick={() => setDiagnosticsOpen(true)}
                className="text-[11px] font-semibold text-amber-300 underline"
              >
                Diagnostics
              </button>
            </div>
          )}

          {/* Non-intrusive media/toolbar error banner */}
          {(mediaError || toolbarError) && (
            <div
              role="alert"
              className="absolute left-1/2 top-4 z-40 flex -translate-x-1/2 items-center gap-3 rounded-xl border border-rose-500/40 bg-[#1a0d14]/95 px-4 py-2 text-xs text-rose-200 shadow-2xl backdrop-blur-md"
            >
              <span>{mediaError || toolbarError}</span>
              <button
                type="button"
                onClick={() => {
                  useMediaStore.getState().setMediaError(null);
                  setToolbarError(null);
                }}
                className="text-[11px] font-semibold text-rose-300 underline"
              >
                Dismiss
              </button>
            </div>
          )}
        </div>

        <DiagnosticsDrawer />
        <ChatSidebar />
      </main>

      {/* Bottom Communication Toolbar */}
      <footer className="flex h-15 shrink-0 items-center justify-between gap-2 border-t border-white/8 bg-[#0c0c13] px-4">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void roomController.toggleMicrophone()}
            aria-label={micEnabled ? 'Mute microphone' : 'Unmute microphone'}
            aria-pressed={micEnabled}
            title="Toggle Microphone (V)"
            className={`inline-flex h-10 items-center gap-2 rounded-xl px-3.5 text-xs font-medium transition ${
              micEnabled
                ? 'bg-white/10 text-zinc-100 hover:bg-white/15'
                : 'border border-rose-500/35 bg-rose-500/15 text-rose-200 hover:bg-rose-500/25'
            }`}
          >
            {micEnabled ? (
              <Mic className="h-4 w-4 text-emerald-400" aria-hidden="true" />
            ) : (
              <MicOff className="h-4 w-4" aria-hidden="true" />
            )}
            <span className="hidden md:inline">{micEnabled ? 'Mic On' : 'Mic Muted'}</span>
          </button>

          <button
            type="button"
            onClick={() => void roomController.toggleCamera()}
            aria-label={cameraEnabled ? 'Turn camera off' : 'Turn camera on'}
            aria-pressed={cameraEnabled}
            title="Toggle Camera (C)"
            className={`inline-flex h-10 items-center gap-2 rounded-xl px-3.5 text-xs font-medium transition ${
              cameraEnabled
                ? 'bg-white/10 text-zinc-100 hover:bg-white/15'
                : 'border border-white/10 bg-white/4 text-zinc-300 hover:bg-white/10'
            }`}
          >
            {cameraEnabled ? (
              <Video className="h-4 w-4 text-violet-400" aria-hidden="true" />
            ) : (
              <VideoOff className="h-4 w-4" aria-hidden="true" />
            )}
            <span className="hidden md:inline">{cameraEnabled ? 'Cam On' : 'Cam Off'}</span>
          </button>
        </div>

        {/* Center: Movie & Viewing Mode Controls */}
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={
              snapshot.viewingMode === 'screen_share' ||
              snapshot.viewingMode === 'idle' ||
              (snapshot.viewingMode === 'local_stream' && !isHost)
            }
            onClick={() => toolbarFileInputRef.current?.click()}
            title="Select a local movie file"
            className="inline-flex h-10 items-center gap-2 rounded-xl border border-white/10 bg-white/5 px-3 text-xs font-medium text-zinc-200 transition hover:bg-white/10 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <Film className="h-4 w-4 text-violet-400" aria-hidden="true" />
            <span className="hidden sm:inline">Select Movie</span>
          </button>

          <label className="inline-flex items-center gap-1.5">
            <span className="visually-hidden">Viewing mode</span>
            <select
              aria-label="Viewing mode"
              disabled={!isHost}
              value={snapshot.viewingMode}
              onChange={(e) => void handleModeChange(e.target.value as ViewingMode)}
              title={isHost ? 'Switch viewing mode' : 'Only the host can switch viewing mode'}
              className="h-10 rounded-xl border border-white/10 bg-[#141420] px-3 text-xs font-medium text-zinc-100 disabled:cursor-not-allowed disabled:opacity-60"
            >
              <option value="synchronized_local">Mode A: Synced Local File</option>
              <option value="local_stream" disabled={!caps.captureStream}>
                Mode B: Local File Stream {!caps.captureStream ? '(Unsupported)' : ''}
              </option>
              <option value="screen_share" disabled={!caps.getDisplayMedia}>
                Mode C: Screen Share {!caps.getDisplayMedia ? '(Unsupported)' : ''}
              </option>
              <option value="idle">Lobby (Idle)</option>
            </select>
          </label>

          <button
            type="button"
            disabled={!caps.getDisplayMedia || (!isHost && snapshot.viewingMode !== 'screen_share')}
            onClick={() => {
              void roomController
                .startScreenShare(useUiStore.getState().preferredStreamQuality)
                .catch((err) => {
                  if (!(err instanceof DOMException && err.name === 'NotAllowedError')) {
                    setToolbarError(
                      err instanceof Error ? err.message : 'Screen sharing failed.',
                    );
                  }
                });
            }}
            title="Screen sharing"
            className={`inline-flex h-10 items-center gap-1.5 rounded-xl px-3 text-xs font-medium transition disabled:cursor-not-allowed disabled:opacity-40 ${
              snapshot.viewingMode === 'screen_share'
                ? 'bg-sky-600 text-white'
                : 'border border-white/10 bg-white/5 text-zinc-200 hover:bg-white/10'
            }`}
          >
            <MonitorUp className="h-4 w-4" aria-hidden="true" />
            <span className="hidden lg:inline">Share Screen</span>
          </button>
        </div>

        {/* Right: Chat, Theatre, Fullscreen, Leave */}
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setChatOpen(!chatOpen)}
            aria-label="Toggle chat panel"
            aria-pressed={chatOpen}
            title="Toggle Chat"
            className={`relative inline-flex h-10 items-center gap-1.5 rounded-xl px-3 text-xs font-medium transition ${
              chatOpen
                ? 'bg-violet-600 text-white'
                : 'border border-white/10 bg-white/5 text-zinc-200 hover:bg-white/10'
            }`}
          >
            <MessageSquare className="h-4 w-4" aria-hidden="true" />
            <span className="hidden md:inline">Chat</span>
            {unreadCount > 0 && !chatOpen && (
              <span className="inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-rose-500 px-1 text-[10px] font-bold text-white">
                {unreadCount}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => setTheatreMode(!theatreMode)}
            aria-label="Toggle theatre mode"
            aria-pressed={theatreMode}
            title="Theatre Mode"
            className={`hidden h-10 items-center justify-center rounded-xl px-2.5 text-xs transition sm:inline-flex ${
              theatreMode
                ? 'bg-violet-600 text-white'
                : 'border border-white/10 bg-white/5 text-zinc-300 hover:bg-white/10'
            }`}
          >
            <Tv2 className="h-4 w-4" aria-hidden="true" />
          </button>

          <button
            type="button"
            onClick={() => void toggleFullscreen()}
            aria-label={isFullscreen ? 'Exit fullscreen' : 'Fullscreen theatre'}
            title="Fullscreen (F)"
            className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-white/10 bg-white/5 text-zinc-200 hover:bg-white/10"
          >
            {isFullscreen ? (
              <Minimize className="h-4 w-4" aria-hidden="true" />
            ) : (
              <Maximize className="h-4 w-4" aria-hidden="true" />
            )}
          </button>

          <button
            type="button"
            onClick={() => void roomController.leaveRoom()}
            aria-label="Leave room"
            title="Leave Room"
            className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-rose-500/30 bg-rose-500/12 text-rose-200 hover:bg-rose-500/25 sm:hidden"
          >
            <LogOut className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      </footer>

      <SettingsModal />
    </div>
  );
};
