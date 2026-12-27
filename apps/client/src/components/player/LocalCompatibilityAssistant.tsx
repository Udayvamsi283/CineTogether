import React, { useState } from 'react';
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  FileSearch,
  FolderOpen,
  MonitorUp,
  Play,
  RefreshCw,
  Terminal,
} from 'lucide-react';
import { buildCompatibilityRecommendation } from '@/lib/media/compatibilityAssistant';
import { roomController } from '@/services/roomController';
import { usePlaybackStore } from '@/stores/usePlaybackStore';
import { useRoomStore } from '@/stores/useRoomStore';

interface LocalCompatibilityAssistantProps {
  onChooseAnotherMovie: () => void;
  onRetryProbe?: () => void;
  showInlineForReady?: boolean;
}

function formatDecodeState(val: boolean | 'unknown' | undefined): string {
  if (val === true) return 'Decodable';
  if (val === false) return 'Unsupported';
  return 'Unknown';
}

export const LocalCompatibilityAssistant: React.FC<LocalCompatibilityAssistantProps> = ({
  onChooseAnotherMovie,
  onRetryProbe,
  showInlineForReady = false,
}) => {
  const localMetadata = usePlaybackStore((s) => s.localMetadata);
  const playbackError = usePlaybackStore((s) => s.playbackError);
  const playbackErrorCode = usePlaybackStore((s) => s.playbackErrorCode);
  const nativePlaybackTest = usePlaybackStore((s) => s.nativePlaybackTest);
  const setNativePlaybackTest = usePlaybackStore((s) => s.setNativePlaybackTest);
  const viewingMode = useRoomStore((s) => s.snapshot?.viewingMode ?? 'idle');

  const [showMediaInfo, setShowMediaInfo] = useState(false);
  const [selectedAudioIdx, setSelectedAudioIdx] = useState(0);
  const [selectedSubIdx, setSelectedSubIdx] = useState<number | null>(null);
  const [copiedCmdId, setCopiedCmdId] = useState<string | null>(null);

  if (!localMetadata) return null;

  const probeStatus = localMetadata.probeStatus ?? 'ready';
  const hasIssue =
    Boolean(playbackError) ||
    probeStatus === 'partial' ||
    probeStatus === 'unsupported' ||
    probeStatus === 'timeout' ||
    probeStatus === 'error';

  if (!hasIssue && !showInlineForReady) {
    return (
      <div className="mt-2">
        <button
          type="button"
          onClick={() => setShowMediaInfo((prev) => !prev)}
          data-testid="view-media-info-button"
          className="inline-flex items-center gap-1.5 text-[11px] font-medium text-violet-300 hover:underline"
        >
          {showMediaInfo ? (
            <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
          ) : (
            <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
          )}
          <FileSearch className="h-3 w-3" aria-hidden="true" />
          View Media Information
        </button>

        {showMediaInfo && (
          <MediaInfoGrid metadata={localMetadata} errorCode={playbackErrorCode} />
        )}
      </div>
    );
  }

  const rec = buildCompatibilityRecommendation({
    metadata: localMetadata,
    errorCode: playbackErrorCode,
    errorMessage: playbackError,
    selectedAudioTrackIndex: selectedAudioIdx,
    selectedSubtitleTrackIndex: selectedSubIdx,
    viewingMode,
  });

  if (!rec) return null;

  const audioTracks = localMetadata.audioTracks ?? [];
  const subtitleTracks = localMetadata.subtitleTracks ?? [];
  const primaryCommand = rec.commands[0];

  const handleCopyCommand = async (id: string, command: string) => {
    try {
      await navigator.clipboard.writeText(command);
      setCopiedCmdId(id);
      window.setTimeout(() => setCopiedCmdId(null), 2000);
    } catch {
      // Clipboard API may be unavailable in non-focused contexts
    }
  };

  const handleTestNative = () => {
    roomController.pauseFileHashingForPlayback();
    setNativePlaybackTest(true);
  };

  const toneCls =
    probeStatus === 'partial'
      ? 'border-amber-500/35 bg-amber-950/35 text-amber-100'
      : hasIssue
        ? 'border-rose-500/35 bg-rose-950/30 text-rose-100'
        : 'border-emerald-500/30 bg-emerald-950/25 text-emerald-100';

  return (
    <div
      data-testid="compatibility-assistant"
      className={`mt-3 rounded-xl border p-3.5 text-xs ${toneCls}`}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex items-start gap-2">
          <AlertTriangle
            className={`mt-0.5 h-4 w-4 shrink-0 ${
              probeStatus === 'partial' ? 'text-amber-400' : 'text-rose-400'
            }`}
            aria-hidden="true"
          />
          <div>
            <p className="text-[10px] font-semibold uppercase tracking-wide opacity-80">
              {rec.tierLabel}
              {playbackErrorCode ? ` · ${playbackErrorCode}` : ''}
            </p>
            <p className="mt-0.5 font-semibold">{rec.headline}</p>
            <p className="mt-1 text-[11px] opacity-90">{rec.explanation}</p>
            <p className="mt-1 text-[11px] opacity-80">
              <strong>Quality impact:</strong> {rec.qualityImpact}
            </p>
          </div>
        </div>
      </div>

      {/* Functional action buttons */}
      <div className="mt-3 flex flex-wrap gap-2">
        {onRetryProbe && (
          <button
            type="button"
            onClick={onRetryProbe}
            data-testid="retry-probe-button"
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-white/10 px-2.5 py-1.5 text-[11px] font-medium text-white hover:bg-white/20"
          >
            <RefreshCw className="h-3 w-3" aria-hidden="true" />
            Retry
          </button>
        )}

        {viewingMode === 'synchronized_local' && (
          <button
            type="button"
            onClick={handleTestNative}
            data-testid="test-native-playback-button"
            className="inline-flex items-center gap-1.5 rounded-lg border border-sky-400/35 bg-sky-500/20 px-2.5 py-1.5 text-[11px] font-medium text-sky-100 hover:bg-sky-500/30"
          >
            <Play className="h-3 w-3" aria-hidden="true" />
            {nativePlaybackTest ? 'Native Test Active' : 'Test Native Playback'}
          </button>
        )}

        <button
          type="button"
          onClick={() => setShowMediaInfo((prev) => !prev)}
          data-testid="view-media-info-button"
          className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-white/8 px-2.5 py-1.5 text-[11px] font-medium text-zinc-100 hover:bg-white/15"
        >
          <FileSearch className="h-3 w-3" aria-hidden="true" />
          {showMediaInfo ? 'Hide Media Information' : 'View Media Information'}
        </button>

        {primaryCommand && (
          <button
            type="button"
            onClick={() => void handleCopyCommand(primaryCommand.id, primaryCommand.command)}
            data-testid="copy-ffmpeg-command-button"
            className="inline-flex items-center gap-1.5 rounded-lg border border-violet-400/35 bg-violet-600/30 px-2.5 py-1.5 text-[11px] font-medium text-violet-100 hover:bg-violet-600/45"
          >
            {copiedCmdId === primaryCommand.id ? (
              <>
                <Check className="h-3 w-3 text-emerald-300" aria-hidden="true" />
                Copied Command!
              </>
            ) : (
              <>
                <Copy className="h-3 w-3" aria-hidden="true" />
                Copy Local Conversion Command
              </>
            )}
          </button>
        )}

        <button
          type="button"
          onClick={onChooseAnotherMovie}
          className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-white/8 px-2.5 py-1.5 text-[11px] font-medium text-zinc-100 hover:bg-white/15"
        >
          <FolderOpen className="h-3 w-3" aria-hidden="true" />
          Choose Another Movie
        </button>

        <button
          type="button"
          onClick={() => void roomController.changeViewingMode('screen_share')}
          data-testid="use-screen-share-button"
          className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-400/35 bg-emerald-600/25 px-2.5 py-1.5 text-[11px] font-medium text-emerald-100 hover:bg-emerald-600/40"
        >
          <MonitorUp className="h-3 w-3" aria-hidden="true" />
          Use Screen Sharing
        </button>
      </div>

      {/* Expandable detected stream info + local FFmpeg options */}
      {showMediaInfo && (
        <div className="mt-3 space-y-2.5 border-t border-white/10 pt-2.5">
          <MediaInfoGrid metadata={localMetadata} errorCode={playbackErrorCode} />

          {/* Audio/subtitle track selectors for FFmpeg command generation */}
          {(audioTracks.length > 1 || subtitleTracks.length > 0) && (
            <div className="flex flex-wrap gap-3 rounded-lg border border-white/10 bg-black/30 p-2 text-[11px]">
              {audioTracks.length > 1 && (
                <label className="flex items-center gap-1.5">
                  <span className="text-zinc-300">Audio track for conversion:</span>
                  <select
                    value={selectedAudioIdx}
                    onChange={(e) => setSelectedAudioIdx(Number(e.target.value))}
                    className="rounded border border-white/15 bg-[#0b0b12] px-1.5 py-0.5 text-zinc-100"
                  >
                    {audioTracks.map((t) => (
                      <option key={t.index} value={t.index}>
                        #{t.index + 1} · {t.language ?? 'und'} · {t.codec}
                      </option>
                    ))}
                  </select>
                </label>
              )}

              {subtitleTracks.length > 0 && (
                <label className="flex items-center gap-1.5">
                  <span className="text-zinc-300">Subtitle track:</span>
                  <select
                    value={selectedSubIdx === null ? '' : String(selectedSubIdx)}
                    onChange={(e) =>
                      setSelectedSubIdx(e.target.value === '' ? null : Number(e.target.value))
                    }
                    className="rounded border border-white/15 bg-[#0b0b12] px-1.5 py-0.5 text-zinc-100"
                  >
                    <option value="">None / keep separate .srt</option>
                    {subtitleTracks.map((s) => (
                      <option key={s.index} value={s.index}>
                        #{s.index + 1} · {s.language ?? 'und'} · {s.codec}
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </div>
          )}

          {rec.commands.length > 0 && (
            <div className="space-y-1.5">
              <p className="flex items-center gap-1.5 text-[11px] font-semibold text-zinc-200">
                <Terminal className="h-3.5 w-3.5 text-violet-300" aria-hidden="true" />
                Local FFmpeg Commands (runs on your PC, original file stays intact)
              </p>
              {rec.commands.map((cmd) => (
                <div
                  key={cmd.id}
                  className="rounded-lg border border-white/10 bg-black/45 p-2 text-[10px]"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-zinc-200">{cmd.title}</span>
                    <button
                      type="button"
                      onClick={() => void handleCopyCommand(cmd.id, cmd.command)}
                      className="rounded bg-white/10 px-2 py-0.5 text-[10px] text-zinc-200 hover:bg-white/20"
                    >
                      {copiedCmdId === cmd.id ? 'Copied' : 'Copy'}
                    </button>
                  </div>
                  <p className="mt-0.5 text-zinc-400">{cmd.description}</p>
                  <pre className="ct-scroller mt-1 overflow-x-auto rounded bg-black/70 px-2 py-1 font-mono text-[10px] text-violet-200">
                    {cmd.command}
                  </pre>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};

const MediaInfoGrid: React.FC<{
  metadata: NonNullable<ReturnType<typeof usePlaybackStore.getState>['localMetadata']>;
  errorCode: string | null;
}> = ({ metadata, errorCode }) => (
  <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 rounded-lg border border-white/10 bg-black/35 p-2.5 text-[11px] sm:grid-cols-3">
    <div>
      <dt className="text-zinc-400">Container</dt>
      <dd className="font-mono text-zinc-100">{metadata.container ?? 'Unknown'}</dd>
    </div>
    <div>
      <dt className="text-zinc-400">Video Codec</dt>
      <dd className="font-mono text-zinc-100">
        {metadata.videoCodec ?? 'Unknown'}
        {metadata.videoProfile ? ` (${metadata.videoProfile})` : ''}
      </dd>
    </div>
    <div>
      <dt className="text-zinc-400">Bit Depth / Chroma</dt>
      <dd className="font-mono text-zinc-100">
        {metadata.bitDepth ? `${metadata.bitDepth}-bit` : 'Unknown'}
        {metadata.chromaFormat ? ` · ${metadata.chromaFormat}` : ''}
      </dd>
    </div>
    <div>
      <dt className="text-zinc-400">HDR / Transfer</dt>
      <dd className="font-mono text-zinc-100">{metadata.hdrFormat ?? 'Unknown / SDR'}</dd>
    </div>
    <div>
      <dt className="text-zinc-400">Frame Rate</dt>
      <dd className="font-mono text-zinc-100">
        {metadata.frameRate ? `${metadata.frameRate} fps` : 'Unknown'}
      </dd>
    </div>
    <div>
      <dt className="text-zinc-400">Primary Audio</dt>
      <dd className="font-mono text-zinc-100">{metadata.audioCodec ?? 'Unknown'}</dd>
    </div>
    <div>
      <dt className="text-zinc-400">Browser Video</dt>
      <dd className="font-mono text-zinc-100">{formatDecodeState(metadata.videoDecodable)}</dd>
    </div>
    <div>
      <dt className="text-zinc-400">Browser Audio</dt>
      <dd className="font-mono text-zinc-100">{formatDecodeState(metadata.audioDecodable)}</dd>
    </div>
    <div>
      <dt className="text-zinc-400">Probe Status</dt>
      <dd className="font-mono text-zinc-100">
        {metadata.probeStatus ?? 'ready'}
        {errorCode ? ` (${errorCode})` : ''}
      </dd>
    </div>
    {metadata.audioTracks && metadata.audioTracks.length > 0 && (
      <div className="col-span-2 sm:col-span-3">
        <dt className="text-zinc-400">Audio Tracks ({metadata.audioTracks.length})</dt>
        <dd className="font-mono text-zinc-200">
          {metadata.audioTracks
            .map(
              (a) =>
                `#${a.index + 1} ${a.language ?? 'und'}: ${a.codec}${
                  a.channels ? ` (${a.channels}ch)` : ''
                }`,
            )
            .join(' · ')}
        </dd>
      </div>
    )}
    {metadata.subtitleTracks && metadata.subtitleTracks.length > 0 && (
      <div className="col-span-2 sm:col-span-3">
        <dt className="text-zinc-400">
          Embedded Subtitles ({metadata.subtitleTracks.length} — MKV/ASS/PGS may require external .srt/.vtt in browsers)
        </dt>
        <dd className="font-mono text-zinc-200">
          {metadata.subtitleTracks
            .map((s) => `#${s.index + 1} ${s.language ?? 'und'}: ${s.codec}`)
            .join(' · ')}
        </dd>
      </div>
    )}
  </dl>
);
