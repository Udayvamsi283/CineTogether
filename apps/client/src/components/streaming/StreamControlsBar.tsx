import React, { useRef, useState } from 'react';
import {
  AlertTriangle,
  FolderOpen,
  MonitorUp,
  Radio,
  Square,
} from 'lucide-react';
import {
  STREAMING_QUALITY_PRESETS,
  type StreamingQualityPreset,
} from '@cinetogether/shared';
import {
  getDesktopBridge,
  isDesktopEnvironment,
  type ConversionStrategy,
} from '@/lib/desktop/desktopBridge';
import { detectBrowserCapabilities } from '@/lib/media/capability';
import { roomController } from '@/services/roomController';
import { useDiagnosticsStore } from '@/stores/useDiagnosticsStore';
import { useMediaStore } from '@/stores/useMediaStore';
import { usePlaybackStore } from '@/stores/usePlaybackStore';
import { useRoomStore } from '@/stores/useRoomStore';
import { useUiStore } from '@/stores/useUiStore';
import { LocalCompatibilityAssistant } from '@/components/player/LocalCompatibilityAssistant';
import { DesktopCaptureModal } from './DesktopCaptureModal';

interface StreamControlsBarProps {
  videoRef: React.RefObject<HTMLVideoElement | null>;
}

const QUALITY_OPTIONS: StreamingQualityPreset[] = ['auto', '720p', '1080p', '1440p', '4k'];

export const StreamControlsBar: React.FC<StreamControlsBarProps> = ({ videoRef }) => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const snapshot = useRoomStore((s) => s.snapshot);
  const participantId = useRoomStore((s) => s.participantId);
  const preferredQuality = useUiStore((s) => s.preferredStreamQuality);
  const setPreferredQuality = useUiStore((s) => s.setPreferredStreamQuality);
  const screenShareAudioWarning = useMediaStore((s) => s.screenShareAudioWarning);
  const streamStage = useMediaStore((s) => s.streamStage);
  const mediaConnectionState = useMediaStore((s) => s.mediaConnectionState);
  const desktopRuntime = useMediaStore((s) => s.desktopRuntime);
  const conversionJob = useMediaStore((s) => s.conversionJob);
  const mediaStats = useDiagnosticsStore((s) => s.mediaStats);
  const localFile = usePlaybackStore((s) => s.localFile);
  const localMetadata = usePlaybackStore((s) => s.localMetadata);
  const playbackError = usePlaybackStore((s) => s.playbackError);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [showVlcHelp, setShowVlcHelp] = useState(false);
  const [capturePickerOpen, setCapturePickerOpen] = useState(false);
  const [conversionStrategy, setConversionStrategy] =
    useState<ConversionStrategy>('audio_aac');

  if (!snapshot) return null;
  if (snapshot.viewingMode !== 'local_stream' && snapshot.viewingMode !== 'screen_share') {
    return null;
  }

  const caps = detectBrowserCapabilities();
  const isHost = snapshot.hostParticipantId === participantId;
  const activeStream = snapshot.activeStream;
  const isSharer = activeStream?.sharerParticipantId === participantId;

  const handleLocalStreamFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !videoRef.current) return;
    setErrorMsg(null);
    try {
      await roomController.startLocalFileStream(
        videoRef.current,
        file,
        preferredQuality,
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to start local stream.');
    }
  };

  const handleStartScreenShare = async () => {
    setErrorMsg(null);
    if (isDesktopEnvironment()) {
      setCapturePickerOpen(true);
      return;
    }
    try {
      await roomController.startScreenShare(preferredQuality);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'NotAllowedError') {
        setErrorMsg('Screen share selection was cancelled.');
      } else {
        setErrorMsg(err instanceof Error ? err.message : 'Failed to start screen share.');
      }
    }
  };

  const handleDesktopPrepareAndStream = async () => {
    const bridge = getDesktopBridge();
    const videoEl = videoRef.current;
    if (!bridge || !videoEl) return;
    setErrorMsg(null);
    try {
      const picked = await bridge.pickMovieFile();
      if (!picked) return;
      await roomController.startModeBCompatibilityConversion({
        videoElement: videoEl,
        handleId: picked.handleId,
        strategy: conversionStrategy,
        quality: preferredQuality,
      });
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Compatibility preparation failed.',
      );
    }
  };

  const handleQualityChange = async (next: StreamingQualityPreset) => {
    setPreferredQuality(next);
    if (isSharer) {
      await roomController.applyMediaStreamQuality(next);
    }
  };

  const stageLabel = (() => {
    switch (streamStage) {
      case 'waiting_source':
        return 'Waiting for source video';
      case 'capturing':
        return 'Capturing movie';
      case 'negotiating':
        return 'Negotiating connection';
      case 'connecting':
        return 'Connecting';
      case 'sending':
        return 'Sending movie';
      case 'receiving':
        return 'Receiving movie';
      case 'blocked':
        return 'Playback blocked (click Enable)';
      case 'failed':
        return 'Connection failed (TURN relay recommended)';
      default:
        return activeStream ? 'Connecting' : 'Idle';
    }
  })();

  const achievedRes =
    mediaStats?.videoWidth && mediaStats?.videoHeight
      ? `${mediaStats.videoWidth}×${mediaStats.videoHeight}`
      : null;
  const achievedFps =
    mediaStats?.framesPerSecond !== null && mediaStats?.framesPerSecond !== undefined
      ? `${mediaStats.framesPerSecond} fps`
      : null;
  const achievedBitrate = isSharer
    ? mediaStats?.sendBitrateKbps !== null && mediaStats?.sendBitrateKbps !== undefined
      ? `${(mediaStats.sendBitrateKbps / 1000).toFixed(2)} Mbps`
      : null
    : mediaStats?.receiveBitrateKbps !== null && mediaStats?.receiveBitrateKbps !== undefined
      ? `${(mediaStats.receiveBitrateKbps / 1000).toFixed(2)} Mbps`
      : null;

  return (
    <div className="mx-auto w-full max-w-2xl rounded-2xl border border-white/12 bg-[#11111a]/90 p-4 text-xs shadow-2xl backdrop-blur-xl">
      <input
        ref={fileInputRef}
        type="file"
        accept="video/*,.mkv,.mp4,.webm,.mov"
        onChange={handleLocalStreamFile}
        className="hidden"
      />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="inline-flex h-9 w-9 items-center justify-center rounded-xl bg-indigo-500/15 text-indigo-300">
            {snapshot.viewingMode === 'local_stream' ? (
              <Radio className="h-4.5 w-4.5" aria-hidden="true" />
            ) : (
              <MonitorUp className="h-4.5 w-4.5" aria-hidden="true" />
            )}
          </div>
          <div>
            <h2 className="font-semibold text-zinc-100">
              {snapshot.viewingMode === 'local_stream'
                ? 'Local File Streaming (WebRTC Re-encoded)'
                : 'Screen & Tab Sharing'}
            </h2>
            <p className="text-[11px] text-zinc-400">
              {snapshot.viewingMode === 'local_stream'
                ? 'Adaptive WebRTC stream; does not preserve original file quality.'
                : 'Avoid sharing this CineTogether tab to prevent recursive hall-of-mirrors capture.'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {(isHost || snapshot.viewingMode === 'screen_share') && (
            <label className="inline-flex items-center gap-1.5 text-[11px] text-zinc-300">
              <span>Target:</span>
              <select
                aria-label="Streaming quality target"
                value={preferredQuality}
                onChange={(e) =>
                  void handleQualityChange(e.target.value as StreamingQualityPreset)
                }
                className="rounded-lg border border-white/12 bg-[#0b0b11] px-2 py-1.5 text-xs text-zinc-100"
              >
                {QUALITY_OPTIONS.map((q) => (
                  <option key={q} value={q}>
                    {STREAMING_QUALITY_PRESETS[q].label}
                  </option>
                ))}
              </select>
            </label>
          )}

          {snapshot.viewingMode === 'local_stream' && isHost && (
            <>
              {!caps.captureStream ? (
                <button
                  type="button"
                  onClick={() => void roomController.changeViewingMode('screen_share')}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-amber-500 px-3 py-2 font-semibold text-black hover:bg-amber-400"
                >
                  <MonitorUp className="h-3.5 w-3.5" aria-hidden="true" />
                  Use Screen Share Fallback
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-violet-600 px-3 py-2 font-semibold text-white hover:bg-violet-500"
                >
                  <FolderOpen className="h-3.5 w-3.5" aria-hidden="true" />
                  {activeStream ? 'Replace Movie' : 'Select Movie to Stream'}
                </button>
              )}
              {isDesktopEnvironment() && desktopRuntime?.ffmpeg.available && (
                <div className="flex items-center gap-1.5">
                  <select
                    aria-label="FFmpeg compatibility strategy"
                    value={conversionStrategy}
                    onChange={(e) =>
                      setConversionStrategy(e.target.value as ConversionStrategy)
                    }
                    className="rounded-lg border border-white/12 bg-[#0b0b11] px-2 py-1.5 text-[11px] text-zinc-200"
                  >
                    <option value="remux">Tier 3: Fast Remux MP4</option>
                    <option value="audio_aac">Tier 3: Convert Audio → AAC</option>
                    <option value="transcode_sdr">Tier 3: H.264 + AAC (SDR)</option>
                    <option value="transcode_hdr">Tier 3: H.264 + AAC (HDR→SDR)</option>
                  </select>
                  <button
                    type="button"
                    onClick={() => void handleDesktopPrepareAndStream()}
                    className="inline-flex items-center gap-1 rounded-xl border border-violet-400/40 bg-violet-600/20 px-2.5 py-2 text-[11px] font-medium text-violet-100 hover:bg-violet-600/35"
                  >
                    Convert & Stream
                  </button>
                </div>
              )}
            </>
          )}

          {snapshot.viewingMode === 'screen_share' && (
            <button
              type="button"
              disabled={!caps.getDisplayMedia}
              onClick={() => void handleStartScreenShare()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-violet-600 px-3 py-2 font-semibold text-white hover:bg-violet-500 disabled:opacity-50"
            >
              <MonitorUp className="h-3.5 w-3.5" aria-hidden="true" />
              {activeStream ? 'Switch Shared Source' : 'Choose Screen / Tab'}
            </button>
          )}

          {activeStream && (isSharer || isHost) && (
            <button
              type="button"
              onClick={() => void roomController.stopActiveStream()}
              className="inline-flex items-center gap-1.5 rounded-xl border border-rose-500/40 bg-rose-500/15 px-3 py-2 font-semibold text-rose-200 hover:bg-rose-500/25"
            >
              <Square className="h-3 w-3 fill-current" aria-hidden="true" />
              Stop Stream
            </button>
          )}
        </div>
      </div>

      {/* Achieved quality & stage readout */}
      {activeStream && (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/8 bg-[#0b0b12] px-3 py-2 text-[11px] text-zinc-300">
          <div className="flex items-center gap-2">
            <span
              className={`inline-flex h-2 w-2 rounded-full ${
                streamStage === 'sending' || streamStage === 'receiving'
                  ? 'bg-emerald-400'
                  : streamStage === 'failed'
                    ? 'bg-rose-500'
                    : 'bg-amber-400'
              }`}
            />
            <span className="font-medium text-zinc-100">{stageLabel}</span>
            <span className="text-zinc-500">·</span>
            <span className="max-w-[160px] truncate text-zinc-300">{activeStream.title}</span>
            <span className="text-zinc-500">·</span>
            <span>Target: {STREAMING_QUALITY_PRESETS[activeStream.quality].label}</span>
          </div>
          <div className="flex flex-wrap items-center gap-3 text-zinc-400">
            <span>Actual: {achievedRes ?? 'Measuring...'}</span>
            <span>FPS: {achievedFps ?? 'N/A'}</span>
            <span>Bitrate: {achievedBitrate ?? 'N/A'}</span>
            <span>
              Decoded/Sent:{' '}
              {isSharer
                ? (mediaStats?.framesSent ?? 'N/A')
                : (mediaStats?.framesDecoded ?? 'N/A')}
            </span>
            <span>Audio: {activeStream.hasAudio ? 'Active' : 'No audio track'}</span>
          </div>
        </div>
      )}

      {mediaConnectionState === 'failed' && (
        <div
          role="alert"
          className="mt-2.5 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-[11px] text-rose-200"
        >
          WebRTC media connection failed. Over strict NATs or tunnels (such as Cloudflare Quick
          Tunnel), configure a TURN relay server (`TURN_URLS` + `TURN_SHARED_SECRET`) on the
          backend.
        </div>
      )}

      {snapshot.viewingMode === 'screen_share' && (
        <div className="mt-2.5 rounded-xl border border-white/8 bg-[#0b0b12] px-3 py-2 text-[11px] text-zinc-400">
          <button
            type="button"
            onClick={() => setShowVlcHelp(!showVlcHelp)}
            className="font-medium text-violet-300 hover:underline"
          >
            {showVlcHelp
              ? 'Hide VLC & Windows sharing tips'
              : 'Window missing (e.g. VLC)? View browser capture tips'}
          </button>
          {showVlcHelp && (
            <ul className="mt-2 list-disc space-y-1 pl-4 text-[11px] text-zinc-300">
              <li>Keep VLC open and unminimized, and exit VLC fullscreen mode.</li>
              <li>In the browser picker, switch to the <strong>Window</strong> category.</li>
              <li>
                If VLC still does not appear (a Windows/Chromium hardware-overlay limitation), try{' '}
                <strong>Microsoft Edge</strong> or share <strong>Entire Screen</strong>.
              </li>
              <li>
                Window-level audio capture is often unavailable on Windows; opening a compatible
                local video in a <strong>browser tab</strong> is the most reliable way to share both
                video and audio.
              </li>
            </ul>
          )}
        </div>
      )}

      {screenShareAudioWarning && (
        <div
          role="alert"
          className="mt-2.5 flex items-start gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-200"
        >
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400" aria-hidden="true" />
          <span>{screenShareAudioWarning}</span>
        </div>
      )}

      {errorMsg && !playbackError && (
        <div
          role="alert"
          className="mt-2.5 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-[11px] text-rose-200"
        >
          {errorMsg}
        </div>
      )}

      {conversionJob && conversionJob.status === 'running' && (
        <div className="mt-2.5 rounded-xl border border-violet-500/30 bg-violet-950/30 p-3 text-[11px] text-violet-100">
          <div className="flex items-center justify-between gap-2">
            <span>
              Preparing browser-compatible MP4 ({conversionJob.strategy}) ·{' '}
              {Math.round(conversionJob.progress * 100)}%
              {conversionJob.etaSeconds !== null ? ` · ETA ~${conversionJob.etaSeconds}s` : ''}
            </span>
            <button
              type="button"
              onClick={() => void roomController.cancelModeBConversion(conversionJob.jobId)}
              className="rounded-lg border border-white/15 px-2 py-0.5 text-[10px] hover:bg-white/10"
            >
              Cancel
            </button>
          </div>
          <progress
            max={100}
            value={Math.round(conversionJob.progress * 100)}
            className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full"
          />
        </div>
      )}

      {snapshot.viewingMode === 'local_stream' && localMetadata && (
        <LocalCompatibilityAssistant
          onChooseAnotherMovie={() => fileInputRef.current?.click()}
          onRetryProbe={
            localFile
              ? () => {
                  const v = videoRef.current;
                  if (!v) return;
                  void roomController
                    .startLocalFileStream(v, localFile, preferredQuality)
                    .catch((err) =>
                      setErrorMsg(
                        err instanceof Error ? err.message : 'Failed to retry local stream.',
                      ),
                    );
                }
              : undefined
          }
        />
      )}
      <DesktopCaptureModal
        open={capturePickerOpen}
        onClose={() => setCapturePickerOpen(false)}
        onConfirm={(sourceId, includeAudio) => {
          setCapturePickerOpen(false);
          void roomController
            .startScreenShare(preferredQuality, { sourceId, includeAudio })
            .catch((err) => {
              setErrorMsg(err instanceof Error ? err.message : 'Screen share failed.');
            });
        }}
      />
    </div>
  );
};
