import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Download,
  Film,
  Lock,
  MonitorUp,
  Radio,
  ShieldCheck,
  Sparkles,
  Users,
  Video,
} from 'lucide-react';
import { BrandLogo } from '@/components/common/BrandLogo';
import { isDesktopEnvironment } from '@/lib/desktop/desktopBridge';
import { detectBrowserCapabilities } from '@/lib/media/capability';
import { roomController } from '@/services/roomController';
import { getApiBaseUrl } from '@/services/socketService';
import { useMediaStore } from '@/stores/useMediaStore';
import { useRoomStore } from '@/stores/useRoomStore';
import { useUiStore } from '@/stores/useUiStore';

function extractInviteToken(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  try {
    const url = new URL(trimmed);
    const fromQuery = url.searchParams.get('invite');
    if (fromQuery) return fromQuery;
    const match = url.pathname.match(/\/join\/([^/]+)/);
    if (match?.[1]) return match[1];
  } catch {
    // Plain token input
  }
  return trimmed;
}

export const HomePage: React.FC = () => {
  const storedName = useUiStore((s) => s.displayName);
  const setStoredName = useUiStore((s) => s.setDisplayName);
  const roomError = useRoomStore((s) => s.roomError);
  const expiredReason = useRoomStore((s) => s.expiredReason);
  const setRoomError = useRoomStore((s) => s.setRoomError);

  const [displayName, setDisplayName] = useState(storedName || '');
  const [roomName, setRoomName] = useState('');
  const [createPassword, setCreatePassword] = useState('');
  const [initialInvite] = useState(() => {
    const params = new URLSearchParams(window.location.search);
    const inviteFromUrl = params.get('invite');
    const pathMatch = window.location.pathname.match(/\/join\/([^/]+)/);
    return inviteFromUrl || pathMatch?.[1] || '';
  });
  const [inviteInput, setInviteInput] = useState(initialInvite);
  const [joinPassword, setJoinPassword] = useState('');
  const [activeTab, setActiveTab] = useState<'create' | 'join'>(
    initialInvite ? 'join' : 'create',
  );
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [serverCapabilities, setServerCapabilities] = useState<{
    turnConfigured: boolean;
    maxRoomCapacity: number;
  } | null>(null);

  const browserCaps = useMemo(() => detectBrowserCapabilities(), []);
  const desktopRuntime = useMediaStore((s) => s.desktopRuntime);
  const inDesktop = isDesktopEnvironment();

  useEffect(() => {
    const base = getApiBaseUrl();
    fetch(`${base}/api/capabilities`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data) setServerCapabilities(data);
      })
      .catch(() => undefined);
  }, [desktopRuntime?.serverUrl]);

  const handleCreateRoom = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setRoomError(null);

    const name = displayName.trim();
    if (!name) {
      setFormError('Please enter your display name.');
      return;
    }

    setSubmitting(true);
    try {
      setStoredName(name);
      await roomController.createRoom({
        displayName: name,
        roomName: roomName.trim() || undefined,
        password: createPassword.trim() || undefined,
      });
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to create room.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleJoinRoom = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setRoomError(null);

    const name = displayName.trim();
    const token = extractInviteToken(inviteInput);
    if (!name) {
      setFormError('Please enter your display name.');
      return;
    }
    if (!token) {
      setFormError('Paste an invitation link or room code.');
      return;
    }

    setSubmitting(true);
    try {
      setStoredName(name);
      await roomController.joinRoom({
        inviteToken: token,
        displayName: name,
        password: joinPassword.trim() || undefined,
      });
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to join room.');
    } finally {
      setSubmitting(false);
    }
  };

  const displayBannerError = formError || roomError || expiredReason;

  return (
    <div className="min-h-screen bg-[#09090d] text-zinc-100">
      <header className="mx-auto flex max-w-6xl items-center justify-between px-6 py-5">
        <div className="flex items-center gap-3">
          <BrandLogo size="md" />
          <span className="rounded-full border border-violet-500/30 bg-violet-500/12 px-2.5 py-0.5 text-[11px] font-medium text-violet-200">
            {inDesktop ? 'Desktop Edition (Windows)' : 'Web Edition'}
          </span>
        </div>
        <div className="flex items-center gap-3 text-xs text-zinc-400">
          {inDesktop && desktopRuntime && (
            <span
              className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 ${
                desktopRuntime.mpv.available
                  ? 'border-emerald-500/25 bg-emerald-500/10 text-emerald-300'
                  : 'border-amber-500/25 bg-amber-500/10 text-amber-300'
              }`}
              title={desktopRuntime.mpv.blockedReason || desktopRuntime.mpv.version || ''}
            >
              {desktopRuntime.mpv.available
                ? 'Native mpv Ready'
                : 'mpv Unavailable (Browser Fallback)'}
            </span>
          )}
          <span
            className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 ${
              browserCaps.webrtc && browserCaps.secureContext
                ? 'border-emerald-500/25 bg-emerald-500/10 text-emerald-300'
                : 'border-amber-500/25 bg-amber-500/10 text-amber-300'
            }`}
          >
            {browserCaps.webrtc && browserCaps.secureContext ? (
              <>
                <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                WebRTC Ready
              </>
            ) : (
              <>
                <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
                {browserCaps.secureContext ? 'Limited WebRTC Support' : 'HTTPS Required for Camera'}
              </>
            )}
          </span>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-6 pb-16 pt-6">
        <div className="grid gap-10 lg:grid-cols-[1.1fr_0.9fr] lg:items-start">
          {/* Left column: Value proposition & viewing modes */}
          <section className="space-y-8">
            <div className="space-y-4">
              <div className="inline-flex items-center gap-2 rounded-full border border-violet-500/25 bg-violet-500/10 px-3 py-1 text-xs font-medium text-violet-300">
                <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                Zero Uploads · Original 4K Quality · Private Rooms
              </div>
              <h1 className="text-4xl font-bold tracking-tight text-white sm:text-5xl">
                Watch movies together at{' '}
                <span className="text-violet-400">original local quality.</span>
              </h1>
              <p className="max-w-xl text-base leading-relaxed text-zinc-400">
                CineTogether keeps your 1080p, 1440p, or 4K movie files strictly on your own
                computers while synchronizing playback to the millisecond alongside floating webcam
                bubbles.
              </p>
            </div>

            <div className="grid gap-3.5 sm:grid-cols-3">
              <div className="rounded-xl border border-white/8 bg-[#111119] p-4">
                <div className="mb-2.5 inline-flex h-9 w-9 items-center justify-center rounded-lg bg-violet-500/15 text-violet-300">
                  <Film className="h-4.5 w-4.5" aria-hidden="true" />
                </div>
                <h2 className="text-sm font-semibold text-zinc-100">Synced Local File</h2>
                <p className="mt-1 text-xs leading-relaxed text-zinc-400">
                  Both friends open the same file locally. No uploads, no compression, full native
                  bitrate.
                </p>
              </div>

              <div className="rounded-xl border border-white/8 bg-[#111119] p-4">
                <div className="mb-2.5 inline-flex h-9 w-9 items-center justify-center rounded-lg bg-indigo-500/15 text-indigo-300">
                  <Radio className="h-4.5 w-4.5" aria-hidden="true" />
                </div>
                <h2 className="text-sm font-semibold text-zinc-100">Local File Stream</h2>
                <p className="mt-1 text-xs leading-relaxed text-zinc-400">
                  Only one person has the file? Stream it directly peer-to-peer with WebRTC quality
                  controls.
                </p>
              </div>

              <div className="rounded-xl border border-white/8 bg-[#111119] p-4">
                <div className="mb-2.5 inline-flex h-9 w-9 items-center justify-center rounded-lg bg-sky-500/15 text-sky-300">
                  <MonitorUp className="h-4.5 w-4.5" aria-hidden="true" />
                </div>
                <h2 className="text-sm font-semibold text-zinc-100">Screen Share</h2>
                <p className="mt-1 text-xs leading-relaxed text-zinc-400">
                  Share a browser tab, app window, or desktop with tab/system audio when supported.
                </p>
              </div>
            </div>

            {!inDesktop && (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-violet-500/25 bg-violet-950/20 p-4 text-xs">
                <div>
                  <p className="font-semibold text-violet-200">
                    Watching 10-bit HEVC MKV, Dolby/DTS, or ASS/PGS files?
                  </p>
                  <p className="mt-1 text-zinc-400">
                    Use <strong className="text-zinc-200">CineTogether Desktop for Windows</strong>{' '}
                    (bundled native mpv + FFmpeg) to play virtually any movie format locally without
                    converting first. Web users can still watch MP4/WebM natively or join mixed rooms.
                  </p>
                </div>
                <span className="inline-flex items-center gap-1.5 rounded-xl border border-violet-400/35 bg-violet-600/25 px-3 py-2 font-medium text-violet-100">
                  <Download className="h-3.5 w-3.5" aria-hidden="true" />
                  Windows Installer (V2.0)
                </span>
              </div>
            )}

            <div className="rounded-xl border border-white/8 bg-[#101017] p-4 text-xs leading-relaxed text-zinc-400">
              <div className="flex items-start gap-2.5">
                <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-violet-400" aria-hidden="true" />
                <div className="space-y-1">
                  <p className="font-medium text-zinc-200">Privacy & Network Note</p>
                  <p>
                    No account is required. Movie files never leave your computer in Synced Local
                    mode. Webcam, microphone, and optional streams use encrypted peer-to-peer
                    WebRTC (which reveals peer IP addresses to room participants;{' '}
                    {serverCapabilities?.turnConfigured
                      ? 'TURN relay is configured for strict NATs'
                      : 'STUN direct traversal is active'}
                    ). Only share invitation links with people you trust.
                  </p>
                </div>
              </div>
            </div>
          </section>

          {/* Right column: Create / Join Room card */}
          <section className="rounded-2xl border border-white/10 bg-[#12121b] p-6 shadow-2xl">
            <div
              role="tablist"
              aria-label="Room actions"
              className="mb-5 grid grid-cols-2 gap-1 rounded-xl bg-[#0b0b11] p-1"
            >
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'create'}
                onClick={() => {
                  setActiveTab('create');
                  setFormError(null);
                }}
                className={`rounded-lg py-2 text-sm font-medium transition ${
                  activeTab === 'create'
                    ? 'bg-violet-600 text-white shadow-sm'
                    : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                Create Private Room
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'join'}
                onClick={() => {
                  setActiveTab('join');
                  setFormError(null);
                }}
                className={`rounded-lg py-2 text-sm font-medium transition ${
                  activeTab === 'join'
                    ? 'bg-violet-600 text-white shadow-sm'
                    : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                Join Room
              </button>
            </div>

            {displayBannerError && (
              <div
                role="alert"
                className="mb-4 flex items-start gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-200"
              >
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" aria-hidden="true" />
                <span>{displayBannerError}</span>
              </div>
            )}

            {activeTab === 'create' ? (
              <form onSubmit={handleCreateRoom} className="space-y-4">
                <div>
                  <label htmlFor="create-name" className="mb-1.5 block text-xs font-medium text-zinc-300">
                    Your Display Name
                  </label>
                  <input
                    id="create-name"
                    type="text"
                    required
                    maxLength={40}
                    autoComplete="nickname"
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    placeholder="e.g. Alex"
                    className="w-full rounded-xl border border-white/10 bg-[#0b0b11] px-3.5 py-2.5 text-sm text-zinc-100 placeholder:text-zinc-500 focus:border-violet-500 focus:outline-none"
                  />
                </div>

                <div>
                  <label htmlFor="create-room-name" className="mb-1.5 block text-xs font-medium text-zinc-300">
                    Theatre Name <span className="text-zinc-500">(optional)</span>
                  </label>
                  <input
                    id="create-room-name"
                    type="text"
                    maxLength={60}
                    value={roomName}
                    onChange={(e) => setRoomName(e.target.value)}
                    placeholder="Friday Movie Night"
                    className="w-full rounded-xl border border-white/10 bg-[#0b0b11] px-3.5 py-2.5 text-sm text-zinc-100 placeholder:text-zinc-500 focus:border-violet-500 focus:outline-none"
                  />
                </div>

                <div>
                  <label htmlFor="create-password" className="mb-1.5 block text-xs font-medium text-zinc-300">
                    Room Password <span className="text-zinc-500">(optional)</span>
                  </label>
                  <div className="relative">
                    <Lock
                      className="pointer-events-none absolute left-3.5 top-3 h-4 w-4 text-zinc-500"
                      aria-hidden="true"
                    />
                    <input
                      id="create-password"
                      type="password"
                      maxLength={64}
                      value={createPassword}
                      onChange={(e) => setCreatePassword(e.target.value)}
                      placeholder="Leave blank for link-only access"
                      className="w-full rounded-xl border border-white/10 bg-[#0b0b11] py-2.5 pl-10 pr-3.5 text-sm text-zinc-100 placeholder:text-zinc-500 focus:border-violet-500 focus:outline-none"
                    />
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={submitting}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-violet-600 px-4 py-3 text-sm font-semibold text-white transition hover:bg-violet-500 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  <Video className="h-4 w-4" aria-hidden="true" />
                  {submitting ? 'Creating Private Room...' : 'Create Private Room'}
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </button>
              </form>
            ) : (
              <form onSubmit={handleJoinRoom} className="space-y-4">
                <div>
                  <label htmlFor="join-name" className="mb-1.5 block text-xs font-medium text-zinc-300">
                    Your Display Name
                  </label>
                  <input
                    id="join-name"
                    type="text"
                    required
                    maxLength={40}
                    autoComplete="nickname"
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    placeholder="e.g. Sam"
                    className="w-full rounded-xl border border-white/10 bg-[#0b0b11] px-3.5 py-2.5 text-sm text-zinc-100 placeholder:text-zinc-500 focus:border-violet-500 focus:outline-none"
                  />
                </div>

                <div>
                  <label htmlFor="join-invite" className="mb-1.5 block text-xs font-medium text-zinc-300">
                    Invitation Link or Code
                  </label>
                  <input
                    id="join-invite"
                    type="text"
                    required
                    value={inviteInput}
                    onChange={(e) => setInviteInput(e.target.value)}
                    placeholder="Paste invite URL or token"
                    className="w-full rounded-xl border border-white/10 bg-[#0b0b11] px-3.5 py-2.5 text-sm text-zinc-100 placeholder:text-zinc-500 focus:border-violet-500 focus:outline-none"
                  />
                </div>

                <div>
                  <label htmlFor="join-password" className="mb-1.5 block text-xs font-medium text-zinc-300">
                    Room Password <span className="text-zinc-500">(if required)</span>
                  </label>
                  <div className="relative">
                    <Lock
                      className="pointer-events-none absolute left-3.5 top-3 h-4 w-4 text-zinc-500"
                      aria-hidden="true"
                    />
                    <input
                      id="join-password"
                      type="password"
                      maxLength={64}
                      value={joinPassword}
                      onChange={(e) => setJoinPassword(e.target.value)}
                      placeholder="Optional room password"
                      className="w-full rounded-xl border border-white/10 bg-[#0b0b11] py-2.5 pl-10 pr-3.5 text-sm text-zinc-100 placeholder:text-zinc-500 focus:border-violet-500 focus:outline-none"
                    />
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={submitting}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-violet-600 px-4 py-3 text-sm font-semibold text-white transition hover:bg-violet-500 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  <Users className="h-4 w-4" aria-hidden="true" />
                  {submitting ? 'Joining Room...' : 'Join Room'}
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </button>
              </form>
            )}

            <div className="mt-5 flex flex-wrap items-center justify-between gap-2 border-t border-white/8 pt-4 text-[11px] text-zinc-500">
              <span>Default room capacity: {serverCapabilities?.maxRoomCapacity ?? 2} friends</span>
              <span>
                captureStream: {browserCaps.captureStream ? 'Supported' : 'Screen Share fallback'}
              </span>
            </div>
          </section>
        </div>
      </main>
    </div>
  );
};
