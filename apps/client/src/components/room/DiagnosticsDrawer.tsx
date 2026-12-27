import React, { useEffect, useState } from 'react';
import { Activity, Download, RefreshCw, Trash2, X } from 'lucide-react';
import { playbackDiagnostics } from '@/lib/diagnostics/playbackDiagnostics';
import type { RtcChannelStats } from '@/lib/webrtc/PeerConnectionManager';
import { roomController } from '@/services/roomController';
import { useDiagnosticsStore } from '@/stores/useDiagnosticsStore';
import { useMediaStore } from '@/stores/useMediaStore';
import { usePlaybackStore } from '@/stores/usePlaybackStore';
import { selectLocalParticipant, useRoomStore } from '@/stores/useRoomStore';
import { useUiStore } from '@/stores/useUiStore';

function valOrNa(v: string | number | null | undefined, suffix = ''): string {
  if (v === null || v === undefined || v === '') return 'N/A';
  return `${v}${suffix}`;
}

function formatBytes(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined) return 'N/A';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

const ChannelStatsCard: React.FC<{ title: string; stats: RtcChannelStats | null }> = ({
  title,
  stats,
}) => (
  <div className="rounded-xl border border-white/8 bg-[#0b0b12] p-3">
    <div className="mb-2 flex items-center justify-between">
      <span className="text-xs font-semibold text-zinc-200">{title}</span>
      <span className="rounded-full bg-white/8 px-2 py-0.5 text-[10px] text-zinc-300">
        {stats?.connectionState ?? 'inactive'}
      </span>
    </div>
    <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-[11px]">
      <dt className="text-zinc-500">ICE / Gathering</dt>
      <dd className="text-right font-mono text-zinc-300">
        {valOrNa(stats?.iceConnectionState)} / {valOrNa(stats?.iceGatheringState)}
      </dd>

      <dt className="text-zinc-500">Signaling / SDP</dt>
      <dd className="text-right font-mono text-zinc-300">
        {valOrNa(stats?.signalingState)} / {valOrNa(stats?.sdpNegotiationStatus)}
      </dd>

      <dt className="text-zinc-500">ICE Policy / Restarts</dt>
      <dd className="text-right font-mono text-zinc-300">
        {valOrNa(stats?.iceTransportPolicy)} / {valOrNa(stats?.iceRestartAttempts)}
      </dd>

      <dt className="text-zinc-500">STUN / TURN Ready</dt>
      <dd className="text-right font-mono text-zinc-300">
        {stats ? `${stats.hasStunServer ? 'Yes' : 'No'} / ${stats.hasTurnServer ? 'Yes' : 'No'}` : 'N/A'}
      </dd>

      <dt className="text-zinc-500">Relay / Candidate</dt>
      <dd className="text-right font-mono text-zinc-300">
        {stats?.isRelayed === true
          ? `TURN (${valOrNa(stats.localCandidateType)}→${valOrNa(stats.remoteCandidateType)})`
          : stats?.isRelayed === false
            ? `Direct (${valOrNa(stats.localCandidateType)}→${valOrNa(stats.remoteCandidateType)})`
            : 'N/A'}
      </dd>

      <dt className="text-zinc-500">ICE Candidate Errors</dt>
      <dd className="text-right font-mono text-zinc-300">
        {stats ? stats.iceCandidateErrorCount : 'N/A'}
      </dd>

      <dt className="text-zinc-500">Video Tracks (L / R)</dt>
      <dd className="text-right font-mono text-zinc-300">
        {valOrNa(stats?.localVideoTrackState)} / {valOrNa(stats?.remoteVideoTrackState)}
      </dd>

      <dt className="text-zinc-500">Audio Tracks (L / R)</dt>
      <dd className="text-right font-mono text-zinc-300">
        {valOrNa(stats?.localAudioTrackState)} / {valOrNa(stats?.remoteAudioTrackState)}
      </dd>

      <dt className="text-zinc-500">Network RTT</dt>
      <dd className="text-right font-mono text-zinc-300">{valOrNa(stats?.rttMs, ' ms')}</dd>

      <dt className="text-zinc-500">Send / Recv Bitrate</dt>
      <dd className="text-right font-mono text-zinc-300">
        {valOrNa(stats?.sendBitrateKbps, 'k')} / {valOrNa(stats?.receiveBitrateKbps, 'k')}
      </dd>

      <dt className="text-zinc-500">Bytes Sent / Recv</dt>
      <dd className="text-right font-mono text-zinc-300">
        {formatBytes(stats?.bytesSent)} / {formatBytes(stats?.bytesReceived)}
      </dd>

      <dt className="text-zinc-500">Video Res / FPS</dt>
      <dd className="text-right font-mono text-zinc-300">
        {stats?.videoWidth && stats?.videoHeight
          ? `${stats.videoWidth}×${stats.videoHeight}`
          : 'N/A'}{' '}
        · {valOrNa(stats?.framesPerSecond, ' fps')}
      </dd>

      <dt className="text-zinc-500">Enc / Sent Frames</dt>
      <dd className="text-right font-mono text-zinc-300">
        {valOrNa(stats?.framesEncoded)} / {valOrNa(stats?.framesSent)}
      </dd>

      <dt className="text-zinc-500">Recv / Decoded Frames</dt>
      <dd className="text-right font-mono text-zinc-300">
        {valOrNa(stats?.framesReceived)} / {valOrNa(stats?.framesDecoded)}
      </dd>

      <dt className="text-zinc-500">Jitter / Loss / Drop</dt>
      <dd className="text-right font-mono text-zinc-300">
        {valOrNa(stats?.jitterMs, 'ms')} / {valOrNa(stats?.packetLossPct, '%')} /{' '}
        {valOrNa(stats?.framesDropped)}
      </dd>

      <dt className="text-zinc-500">Codec / Limit</dt>
      <dd className="text-right font-mono text-zinc-300">
        {valOrNa(stats?.codecName)} · {valOrNa(stats?.qualityLimitationReason)}
      </dd>
    </dl>
    {stats?.lastIceCandidateError && (
      <p className="mt-1.5 truncate text-[10px] text-amber-300/90" title={stats.lastIceCandidateError}>
        Last ICE err: {stats.lastIceCandidateError}
      </p>
    )}
  </div>
);

export const DiagnosticsDrawer: React.FC = () => {
  const open = useUiStore((s) => s.diagnosticsOpen);
  const setOpen = useUiStore((s) => s.setDiagnosticsOpen);

  const clockSync = useDiagnosticsStore((s) => s.clockSync);
  const communicationStats = useDiagnosticsStore((s) => s.communicationStats);
  const mediaStats = useDiagnosticsStore((s) => s.mediaStats);

  const estimatedDriftMs = usePlaybackStore((s) => s.estimatedDriftMs);
  const lastSyncUpdateAt = usePlaybackStore((s) => s.lastSyncUpdateAt);
  const syncStatus = usePlaybackStore((s) => s.syncStatus);
  const nativePlaybackTest = usePlaybackStore((s) => s.nativePlaybackTest);
  const setNativePlaybackTest = usePlaybackStore((s) => s.setNativePlaybackTest);
  const localMetadata = usePlaybackStore((s) => s.localMetadata);
  const probeDurationMs = usePlaybackStore((s) => s.probeDurationMs);

  const snapshot = useRoomStore((s) => s.snapshot);
  const turnConfigured = useRoomStore((s) => s.turnConfigured);
  const turnProvider = useRoomStore((s) => s.turnProvider);
  const iceWarning = useRoomStore((s) => s.iceWarning);
  const localParticipant = useRoomStore(selectLocalParticipant);
  const streamStage = useMediaStore((s) => s.streamStage);
  const forceTurnRelay = useMediaStore((s) => s.forceTurnRelay);

  const [, setTimelineTick] = useState(0);

  useEffect(() => {
    if (!open) return;
    return playbackDiagnostics.subscribe(() => {
      setTimelineTick((t) => t + 1);
    });
  }, [open]);

  if (!open) return null;

  const entries = playbackDiagnostics.getEntries();
  const recentEntries = entries.slice(-18).reverse();

  const handleToggleNativeTest = (enabled: boolean) => {
    setNativePlaybackTest(enabled);
    if (enabled) {
      roomController.pauseFileHashingForPlayback();
    } else {
      roomController.resumeFileHashingIfPaused();
    }
    playbackDiagnostics.record({
      event: 'native_test_toggle',
      reason: enabled
        ? 'Native Playback Test enabled (sync corrections & buffering hooks disabled)'
        : 'Native Playback Test disabled (sync engine active)',
    });
  };

  const handleExportReport = () => {
    const json = playbackDiagnostics.buildExportReport({
      roomId: snapshot?.roomId ?? null,
      viewingMode: snapshot?.viewingMode ?? 'idle',
      mediaGeneration: snapshot?.mediaGeneration ?? null,
      nativePlaybackTest,
      pauseTogetherOnBuffering: Boolean(snapshot?.permissions.pauseTogetherOnBuffering),
      turnConfigured,
      turnProvider,
      forceTurnRelay,
      iceWarning,
      clockSync,
      communicationStats,
      mediaStats,
      fileMetadata: localMetadata
        ? {
            fileName: localMetadata.fileName,
            fileSize: localMetadata.fileSize,
            mimeType: localMetadata.mimeType,
            duration: localMetadata.duration,
            width: localMetadata.width,
            height: localMetadata.height,
            container: localMetadata.container,
            videoCodec: localMetadata.videoCodec,
            videoProfile: localMetadata.videoProfile,
            bitDepth: localMetadata.bitDepth,
            chromaFormat: localMetadata.chromaFormat,
            frameRate: localMetadata.frameRate,
            hdrFormat: localMetadata.hdrFormat,
            audioCodec: localMetadata.audioCodec,
            videoDecodable: localMetadata.videoDecodable,
            audioDecodable: localMetadata.audioDecodable,
            probeStatus: localMetadata.probeStatus,
            errorCode: localMetadata.errorCode,
            probeDurationMs,
            audioTrackCount: localMetadata.audioTracks?.length ?? 0,
            subtitleTrackCount: localMetadata.subtitleTracks?.length ?? 0,
          }
        : null,
    });
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `cinetogether-diagnostics-${Date.now()}.json`;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 2000);
  };

  return (
    <aside
      aria-label="Connection diagnostics"
      className="ct-scroller flex h-full w-full flex-col gap-3 overflow-y-auto border-l border-white/10 bg-[#0e0e16] p-4 sm:w-92 shrink-0"
    >
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Activity className="h-4 w-4 text-violet-400" aria-hidden="true" />
          <h2 className="text-sm font-semibold text-zinc-100">Diagnostics & Timeline</h2>
        </div>
        <button
          type="button"
          onClick={() => setOpen(false)}
          aria-label="Close diagnostics"
          className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-zinc-400 hover:bg-white/10 hover:text-zinc-100"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>

      {/* Developer Diagnostic Mode: Native Playback Test */}
      <label className="flex items-center justify-between gap-3 rounded-xl border border-sky-500/25 bg-sky-500/10 px-3 py-2.5 text-xs">
        <div>
          <span className="block font-semibold text-sky-200">Native Playback Test</span>
          <span className="text-[10px] text-sky-300/80">
            Bypasses sync corrections, buffering hooks & hashing to baseline raw local decoding
          </span>
        </div>
        <input
          type="checkbox"
          checked={nativePlaybackTest}
          onChange={(e) => handleToggleNativeTest(e.target.checked)}
        />
      </label>

      {/* Developer Diagnostic Mode: Force TURN Relay */}
      <label
        className={`flex items-center justify-between gap-3 rounded-xl border px-3 py-2.5 text-xs ${
          turnConfigured
            ? 'border-violet-500/25 bg-violet-500/10'
            : 'border-white/10 bg-white/4 opacity-70'
        }`}
      >
        <div>
          <span className="block font-semibold text-violet-200">
            Force TURN Relay (Developer Test)
          </span>
          <span className="text-[10px] text-zinc-300/80">
            {turnConfigured
              ? `Uses iceTransportPolicy: "relay" via ${turnProvider} TURN`
              : 'Requires TURN configuration (Metered Open Relay or Coturn)'}
          </span>
        </div>
        <input
          type="checkbox"
          disabled={!turnConfigured && !forceTurnRelay}
          checked={forceTurnRelay}
          onChange={(e) => void roomController.setForceTurnRelay(e.target.checked)}
          data-testid="force-turn-relay-toggle"
        />
      </label>

      {iceWarning && (
        <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-2.5 text-[11px] text-amber-200">
          {iceWarning}
        </div>
      )}

      {/* Sync metrics */}
      <div className="rounded-xl border border-white/8 bg-[#0b0b12] p-3">
        <div className="mb-2 flex items-center justify-between">
          <span className="text-xs font-semibold text-zinc-200">Playback & Clock Sync</span>
          <button
            type="button"
            onClick={() => void roomController.runClockSyncBurst(4)}
            className="inline-flex items-center gap-1 rounded-md bg-white/8 px-2 py-0.5 text-[10px] text-zinc-300 hover:bg-white/15"
          >
            <RefreshCw className="h-2.5 w-2.5" aria-hidden="true" />
            Resync
          </button>
        </div>
        <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-[11px]">
          <dt className="text-zinc-500">Sync Status</dt>
          <dd className="text-right font-mono capitalize text-zinc-200">{syncStatus}</dd>

          <dt className="text-zinc-500">Estimated Drift</dt>
          <dd className="text-right font-mono text-zinc-200">
            {valOrNa(estimatedDriftMs, ' ms')}
          </dd>

          <dt className="text-zinc-500">Signaling RTT</dt>
          <dd className="text-right font-mono text-zinc-200">
            {valOrNa(clockSync.rttMs, ' ms')}
          </dd>

          <dt className="text-zinc-500">Clock Offset</dt>
          <dd className="text-right font-mono text-zinc-200">
            {clockSync.isSynchronized ? `${clockSync.offsetMs} ms` : 'N/A'}
          </dd>

          <dt className="text-zinc-500">Last Sync Update</dt>
          <dd className="text-right font-mono text-zinc-300">
            {lastSyncUpdateAt
              ? new Date(lastSyncUpdateAt).toLocaleTimeString()
              : 'N/A'}
          </dd>

          <dt className="text-zinc-500">File Verification</dt>
          <dd className="text-right font-mono text-zinc-300">
            {localParticipant?.fileVerification?.status ?? 'unverified'}
          </dd>
        </dl>
      </div>

      <ChannelStatsCard title="Webcam & Voice (WebRTC)" stats={communicationStats} />
      <ChannelStatsCard
        title={`Movie / Screen Stream (${streamStage})`}
        stats={mediaStats}
      />

      {(communicationStats?.connectionState === 'failed' ||
        communicationStats?.iceConnectionState === 'failed' ||
        mediaStats?.connectionState === 'failed' ||
        mediaStats?.iceConnectionState === 'failed') && (
        <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-2.5 text-[11px] text-amber-200">
          <p className="font-semibold">WebRTC ICE connection failed.</p>
          <p className="mt-1">
            {turnConfigured
              ? 'Try "Reconnect WebRTC Media" in Settings to request fresh TURN credentials and restart ICE.'
              : 'No TURN server is configured. Configure Metered Open Relay (TURN_PROVIDER=metered) or Coturn (TURN_URLS + TURN_SHARED_SECRET) for cross-network relay.'}
          </p>
        </div>
      )}

      {/* Playback Event Timeline */}
      <div className="rounded-xl border border-white/8 bg-[#0b0b12] p-3">
        <div className="mb-2 flex items-center justify-between gap-2">
          <span className="text-xs font-semibold text-zinc-200">
            Event Timeline ({entries.length})
          </span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={handleExportReport}
              data-testid="export-diagnostics-button"
              className="inline-flex items-center gap-1 rounded-md bg-violet-600/80 px-2 py-0.5 text-[10px] font-medium text-white hover:bg-violet-500"
            >
              <Download className="h-2.5 w-2.5" aria-hidden="true" />
              Export JSON
            </button>
            <button
              type="button"
              onClick={() => playbackDiagnostics.clear()}
              aria-label="Clear timeline"
              className="inline-flex items-center gap-1 rounded-md bg-white/8 px-1.5 py-0.5 text-[10px] text-zinc-300 hover:bg-white/15"
            >
              <Trash2 className="h-2.5 w-2.5" aria-hidden="true" />
            </button>
          </div>
        </div>
        <div className="ct-scroller max-h-48 space-y-1 overflow-y-auto font-mono text-[10px]">
          {recentEntries.length === 0 ? (
            <p className="text-zinc-500">No playback events recorded yet.</p>
          ) : (
            recentEntries.map((entry) => (
              <div
                key={entry.id}
                className="rounded-md border border-white/6 bg-black/40 px-2 py-1 text-zinc-300"
              >
                <div className="flex items-center justify-between text-violet-300">
                  <span>{entry.event}</span>
                  <span>
                    t={entry.currentTime ?? '-'}s · rs={entry.readyState ?? '-'} · d=
                    {entry.driftMs ?? '-'}ms
                  </span>
                </div>
                <p className="truncate text-zinc-400">{entry.reason}</p>
              </div>
            ))
          )}
        </div>
      </div>

      <div className="flex flex-col gap-2 pt-1">
        <button
          type="button"
          onClick={() => roomController.reconnectMedia()}
          className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-white/12 bg-white/6 px-3 py-2 text-xs font-medium text-zinc-200 hover:bg-white/12"
        >
          <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
          Restart WebRTC ICE Connection
        </button>
        <p className="text-[10px] leading-relaxed text-zinc-500">
          Measurements come directly from RTCPeerConnection.getStats() and NTP-style signaling
          timestamps. Network RTT does not represent end-to-end glass-to-glass display latency.
        </p>
      </div>
    </aside>
  );
};
