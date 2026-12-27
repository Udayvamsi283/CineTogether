import React, { useRef } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  FileVideo,
  FolderOpen,
  Loader2,
  Play,
  RefreshCw,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import { isDesktopEnvironment } from '@/lib/desktop/desktopBridge';
import { roomController } from '@/services/roomController';
import { useMediaStore } from '@/stores/useMediaStore';
import { usePlaybackStore } from '@/stores/usePlaybackStore';
import {
  selectLocalParticipant,
  selectRemoteParticipant,
  useRoomStore,
} from '@/stores/useRoomStore';
import { LocalCompatibilityAssistant } from './LocalCompatibilityAssistant';

function formatBytes(bytes: number): string {
  if (bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let val = bytes;
  let i = 0;
  while (val >= 1024 && i < units.length - 1) {
    val /= 1024;
    i += 1;
  }
  return `${val.toFixed(i >= 2 ? 2 : 0)} ${units[i]}`;
}

function formatDuration(sec: number): string {
  if (!Number.isFinite(sec) || sec <= 0) return '--:--';
  const hrs = Math.floor(sec / 3600);
  const mins = Math.floor((sec % 3600) / 60);
  const secs = Math.floor(sec % 60);
  const pad = (n: number) => String(n).padStart(2, '0');
  return hrs > 0 ? `${hrs}:${pad(mins)}:${pad(secs)}` : `${mins}:${pad(secs)}`;
}

function formatReadiness(readiness: string): { label: string; tone: string } {
  switch (readiness) {
    case 'ready':
      return { label: 'Ready', tone: 'text-emerald-300 bg-emerald-500/15 border-emerald-500/30' };
    case 'reading_metadata':
      return { label: 'Reading metadata...', tone: 'text-sky-300 bg-sky-500/15 border-sky-500/30' };
    case 'checking_compatibility':
      return { label: 'Testing playback...', tone: 'text-sky-300 bg-sky-500/15 border-sky-500/30' };
    case 'verifying_file':
      return { label: 'Verifying...', tone: 'text-violet-300 bg-violet-500/15 border-violet-500/30' };
    case 'buffering':
      return { label: 'Buffering...', tone: 'text-amber-300 bg-amber-500/15 border-amber-500/30' };
    case 'error':
      return { label: 'Playback Error', tone: 'text-rose-300 bg-rose-500/15 border-rose-500/30' };
    case 'disconnected':
      return { label: 'Disconnected', tone: 'text-amber-300 bg-amber-500/15 border-amber-500/30' };
    default:
      return { label: 'Waiting for file', tone: 'text-zinc-300 bg-zinc-500/15 border-white/10' };
  }
}

export const LocalFilePanel: React.FC<{
  onStartMovie: () => void;
  actionError: string | null;
}> = ({ onStartMovie, actionError }) => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const snapshot = useRoomStore((s) => s.snapshot);
  const localParticipant = useRoomStore(selectLocalParticipant);
  const remoteParticipant = useRoomStore(selectRemoteParticipant);
  const participantId = useRoomStore((s) => s.participantId);

  const localMetadata = usePlaybackStore((s) => s.localMetadata);
  const localHashProgress = usePlaybackStore((s) => s.localHashProgress);
  const isHashingFullFile = usePlaybackStore((s) => s.isHashingFullFile);
  const fileVerificationPaused = usePlaybackStore((s) => s.fileVerificationPaused);
  const localFullHash = usePlaybackStore((s) => s.localFullHash);
  const localQuickHash = usePlaybackStore((s) => s.localQuickHash);
  const localObjectUrl = usePlaybackStore((s) => s.localObjectUrl);
  const nativeFileHandleId = usePlaybackStore((s) => s.nativeFileHandleId);
  const activeEngine = usePlaybackStore((s) => s.activeEngine);
  const activeDecoder = usePlaybackStore((s) => s.activeDecoder);
  const playbackError = usePlaybackStore((s) => s.playbackError);
  const nativePlaybackTest = usePlaybackStore((s) => s.nativePlaybackTest);
  const desktopRuntime = useMediaStore((s) => s.desktopRuntime);

  if (!snapshot || snapshot.viewingMode !== 'synchronized_local') return null;

  const isHost = snapshot.hostParticipantId === participantId;
  const verification = localParticipant?.fileVerification ?? null;
  const isMismatch = verification?.status === 'mismatch';
  const allReady = snapshot.participants
    .filter((p) => p.connected)
    .every((p) => p.readiness === 'ready');
  const hasLoadedLocal =
    activeEngine === 'native_mpv' ? Boolean(nativeFileHandleId) : Boolean(localObjectUrl);
  const canStart =
    hasLoadedLocal &&
    allReady &&
    localMetadata?.videoDecodable === true &&
    (!isMismatch || snapshot.mismatchConfirmedByHost);

  const prefersNative =
    isDesktopEnvironment() && roomController.resolvePreferredEngine() === 'native_mpv';

  const probeStatus = localMetadata?.probeStatus ?? (playbackError ? 'error' : 'ready');
  const resolutionBadge = (() => {
    if (!localMetadata) return 'N/A';
    if (localMetadata.width > 0 && localMetadata.height > 0) {
      return `${localMetadata.width}×${localMetadata.height}`;
    }
    if (probeStatus === 'reading_metadata' || probeStatus === 'testing_playback') {
      return 'Probing...';
    }
    if (probeStatus === 'timeout') return 'Timed out';
    if (probeStatus === 'unsupported' || probeStatus === 'error') return 'Incompatible';
    return 'Unknown';
  })();

  const codecSummary = (() => {
    if (!localMetadata) return 'Unknown';
    if (probeStatus === 'reading_metadata') return 'Reading container headers...';
    if (probeStatus === 'testing_playback') return 'Testing browser decoder...';
    if (probeStatus === 'partial') {
      return `${localMetadata.videoCodec ?? 'Video'} decodable · ${localMetadata.audioCodec ?? 'Audio'} unsupported`;
    }
    if (probeStatus === 'ready') {
      return `${localMetadata.videoCodec ?? 'Video'}${
        localMetadata.audioCodec ? ` + ${localMetadata.audioCodec}` : ''
      } · Decodable locally`;
    }
    if (probeStatus === 'timeout') return 'Probe timed out';
    return localMetadata.videoCodec
      ? `${localMetadata.videoCodec}${localMetadata.bitDepth ? ` (${localMetadata.bitDepth}-bit)` : ''} · Unsupported by browser`
      : 'Playback unsupported by browser';
  })();

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      void roomController.selectLocalMovieFile(file);
    }
    e.target.value = '';
  };

  return (
    <div className="mx-auto w-full max-w-xl rounded-2xl border border-white/12 bg-[#11111a]/90 p-5 shadow-2xl backdrop-blur-xl">
      <input
        ref={fileInputRef}
        type="file"
        accept="video/*,.mkv,.mp4,.webm,.mov"
        onChange={handleFileChange}
        className="hidden"
        data-testid="local-movie-file-input"
      />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-violet-500/15 text-violet-300">
            <FileVideo className="h-5 w-5" aria-hidden="true" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-sm font-semibold text-zinc-100">
                Synchronized Local Movie
              </h2>
              <span className="rounded-full border border-violet-500/30 bg-violet-500/15 px-2 py-0.5 text-[10px] font-medium text-violet-200">
                {activeEngine === 'native_mpv' || prefersNative
                  ? 'Engine: Native mpv'
                  : 'Engine: Browser HTML5'}
              </span>
            </div>
            <p className="text-xs text-zinc-400">
              {prefersNative
                ? 'Original local quality via mpv · Supports MKV, HEVC 10-bit, Dolby/DTS & ASS/PGS'
                : 'Original local quality · Never uploaded · MP4 (H.264 + AAC) recommended'}
            </p>
            {isDesktopEnvironment() &&
              desktopRuntime &&
              !desktopRuntime.mpv.available &&
              desktopRuntime.mpv.blockedReason && (
                <p className="mt-1 text-[11px] text-amber-300">
                  Native mpv unavailable ({desktopRuntime.mpv.blockedReason}) — using Browser engine.
                </p>
              )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              if (prefersNative) {
                void roomController.pickAndSelectNativeMovieFile();
              } else {
                fileInputRef.current?.click();
              }
            }}
            className="inline-flex items-center gap-2 rounded-xl bg-violet-600 px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-violet-500"
          >
            <FolderOpen className="h-3.5 w-3.5" aria-hidden="true" />
            {localMetadata ? 'Change Movie' : 'Select Local Movie'}
          </button>
          {prefersNative && (
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="rounded-xl border border-white/12 px-2.5 py-2 text-[11px] text-zinc-300 hover:bg-white/10"
              title="Pick file via browser HTML5 input"
            >
              Browser Picker
            </button>
          )}
        </div>
      </div>

      {/* Selected file metadata */}
      {localMetadata ? (
        <div className="mt-4 rounded-xl border border-white/8 bg-[#0b0b12] p-3.5 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="max-w-[70%] truncate font-medium text-zinc-100">
              {localMetadata.fileName}
            </span>
            <span className="rounded-md bg-white/8 px-2 py-0.5 text-[11px] font-medium text-violet-300">
              {resolutionBadge}
            </span>
          </div>
          <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-zinc-400">
            <span>Size: {formatBytes(localMetadata.fileSize)}</span>
            <span>Duration: {formatDuration(localMetadata.duration)}</span>
            {localMetadata.container && localMetadata.container !== 'unknown' && (
              <span>Container: {localMetadata.container.toUpperCase()}</span>
            )}
            <span>Codec: {codecSummary}</span>
            {(activeDecoder || localMetadata.activeDecoder) && (
              <span>Decoder: {activeDecoder || localMetadata.activeDecoder}</span>
            )}
          </div>
          {localMetadata.compatibilityNote && !playbackError && (
            <p className="mt-2 text-[11px] text-amber-300">{localMetadata.compatibilityNote}</p>
          )}
          <LocalCompatibilityAssistant
            onChooseAnotherMovie={() => fileInputRef.current?.click()}
            onRetryProbe={() => void roomController.retryLocalMovieProbe()}
          />
        </div>
      ) : (
        <div className="mt-4 rounded-xl border border-dashed border-white/15 bg-[#0b0b12]/70 p-4 text-center text-xs text-zinc-400">
          Drop your movie file anywhere onto the theatre, or click{' '}
          <span className="font-medium text-zinc-200">Select Local Movie</span>. After a page
          refresh, reselect your local file so the browser can decode it from disk.
        </div>
      )}

      {/* Verification status */}
      {localMetadata && (
        <div className="mt-3 rounded-xl border border-white/8 bg-[#0b0b12] p-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              {verification?.status === 'fully_verified' && (
                <>
                  <ShieldCheck className="h-4 w-4 text-emerald-400" aria-hidden="true" />
                  <span className="font-medium text-emerald-300">
                    Fully Verified (SHA-256 identical)
                  </span>
                </>
              )}
              {verification?.status === 'quick_match' && (
                <>
                  <CheckCircle2 className="h-4 w-4 text-sky-400" aria-hidden="true" />
                  <span className="font-medium text-sky-300">
                    Quick Match (sampled fingerprint & metadata match)
                  </span>
                </>
              )}
              {verification?.status === 'mismatch' && (
                <>
                  <AlertTriangle className="h-4 w-4 text-amber-400" aria-hidden="true" />
                  <span className="font-medium text-amber-300">File Mismatch Detected</span>
                </>
              )}
              {(!verification || verification.status === 'unverified') && (
                <>
                  <ShieldCheck className="h-4 w-4 text-zinc-400" aria-hidden="true" />
                  <span className="text-zinc-300">
                    {remoteParticipant
                      ? 'Unverified (waiting for friend file)'
                      : 'Unverified (waiting for friend to join)'}
                  </span>
                </>
              )}
            </div>

            {isHashingFullFile ? (
              <div className="flex items-center gap-1.5">
                {fileVerificationPaused && (
                  <button
                    type="button"
                    onClick={() => roomController.resumeFileHashingIfPaused()}
                    className="inline-flex items-center gap-1 rounded-lg border border-white/10 px-2 py-1 text-[11px] text-sky-300 hover:bg-white/8"
                  >
                    Resume ({Math.round(localHashProgress * 100)}%)
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => roomController.cancelFileHashing()}
                  className="inline-flex items-center gap-1 rounded-lg border border-white/10 px-2 py-1 text-[11px] text-zinc-300 hover:bg-white/8"
                >
                  <XCircle className="h-3 w-3" aria-hidden="true" />
                  Cancel ({Math.round(localHashProgress * 100)}%)
                </button>
              </div>
            ) : (
              localQuickHash &&
              !localFullHash && (
                <button
                  type="button"
                  onClick={() => roomController.restartFullHashing()}
                  className="inline-flex items-center gap-1 rounded-lg border border-white/10 px-2 py-1 text-[11px] text-zinc-300 hover:bg-white/8"
                >
                  <RefreshCw className="h-3 w-3" aria-hidden="true" />
                  Verify Full SHA-256
                </button>
              )
            )}
          </div>

          {isHashingFullFile && (
            <div className="mt-2">
              <div className="flex items-center justify-between text-[11px] text-zinc-400">
                <span className="inline-flex items-center gap-1.5">
                  {!fileVerificationPaused && (
                    <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                  )}
                  {fileVerificationPaused
                    ? 'Full-file SHA-256 paused while movie plays (resumes on pause)'
                    : 'Background full-file SHA-256 verification...'}
                </span>
                <span>{Math.round(localHashProgress * 100)}%</span>
              </div>
              <progress
                max={100}
                value={Math.round(localHashProgress * 100)}
                className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full"
              />
            </div>
          )}

          {isMismatch && verification?.mismatchReasons && (
            <div className="mt-2.5 rounded-lg border border-amber-500/30 bg-amber-500/10 p-2.5 text-[11px] text-amber-200">
              <ul className="list-disc space-y-0.5 pl-4">
                {verification.mismatchReasons.map((reason) => (
                  <li key={reason}>{reason}</li>
                ))}
              </ul>
              <p className="mt-1.5 text-amber-300/90">
                Different cuts, intro lengths, or editions may drift out of sync.
              </p>
              {isHost && !snapshot.mismatchConfirmedByHost && (
                <button
                  type="button"
                  onClick={() => void roomController.confirmFileMismatch()}
                  className="mt-2 rounded-lg bg-amber-500 px-2.5 py-1 text-[11px] font-semibold text-black hover:bg-amber-400"
                >
                  Confirm & Proceed Anyway
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {/* Participant readiness pills */}
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex flex-wrap gap-2">
          {snapshot.participants.map((p) => {
            const badge = formatReadiness(p.readiness);
            return (
              <span
                key={p.id}
                className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium ${badge.tone}`}
              >
                <span className="max-w-[100px] truncate">{p.displayName}</span>
                <span>·</span>
                <span>{badge.label}</span>
              </span>
            );
          })}
        </div>

        {(isHost || snapshot.permissions.sharedPlaybackControls) && (
          <button
            type="button"
            disabled={!canStart && !nativePlaybackTest}
            onClick={onStartMovie}
            data-testid="start-movie-button"
            className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white transition hover:bg-emerald-500 disabled:cursor-not-allowed disabled:opacity-45"
          >
            <Play className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
            {nativePlaybackTest ? 'Play Native Test' : 'Start Movie'}
          </button>
        )}
      </div>

      {actionError && !playbackError && (
        <div
          role="alert"
          className="mt-3 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-200"
        >
          {actionError}
        </div>
      )}
    </div>
  );
};
