import React from 'react';
import { Activity, RefreshCw, X } from 'lucide-react';
import type { RtcChannelStats } from '@/lib/webrtc/PeerConnectionManager';
import { roomController } from '@/services/roomController';
import { useDiagnosticsStore } from '@/stores/useDiagnosticsStore';
import { usePlaybackStore } from '@/stores/usePlaybackStore';
import { selectLocalParticipant, useRoomStore } from '@/stores/useRoomStore';
import { useUiStore } from '@/stores/useUiStore';

function valOrNa(v: string | number | null | undefined, suffix = ''): string {
  if (v === null || v === undefined || v === '') return 'N/A';
  return `${v}${suffix}`;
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
    <dl className="grid grid-cols-2 gap-x-3 gap-y-1.5 text-[11px]">
      <dt className="text-zinc-500">ICE State</dt>
      <dd className="text-right font-mono text-zinc-300">{valOrNa(stats?.iceConnectionState)}</dd>

      <dt className="text-zinc-500">Path</dt>
      <dd className="text-right font-mono text-zinc-300">
        {stats?.isRelayed === true
          ? 'TURN Relayed'
          : stats?.isRelayed === false
            ? `Direct (${stats.candidateType ?? 'P2P'})`
            : 'N/A'}
      </dd>

      <dt className="text-zinc-500">Network RTT</dt>
      <dd className="text-right font-mono text-zinc-300">{valOrNa(stats?.rttMs, ' ms')}</dd>

      <dt className="text-zinc-500">Send / Recv</dt>
      <dd className="text-right font-mono text-zinc-300">
        {valOrNa(stats?.sendBitrateKbps, 'k')} / {valOrNa(stats?.receiveBitrateKbps, 'k')}
      </dd>

      <dt className="text-zinc-500">Video Res / FPS</dt>
      <dd className="text-right font-mono text-zinc-300">
        {stats?.videoWidth && stats?.videoHeight
          ? `${stats.videoWidth}×${stats.videoHeight}`
          : 'N/A'}{' '}
        · {valOrNa(stats?.framesPerSecond, ' fps')}
      </dd>

      <dt className="text-zinc-500">Jitter / Loss</dt>
      <dd className="text-right font-mono text-zinc-300">
        {valOrNa(stats?.jitterMs, ' ms')} / {valOrNa(stats?.packetLossPct, '%')}
      </dd>

      <dt className="text-zinc-500">Dropped Frames</dt>
      <dd className="text-right font-mono text-zinc-300">{valOrNa(stats?.framesDropped)}</dd>

      <dt className="text-zinc-500">Codec / Avail Out</dt>
      <dd className="text-right font-mono text-zinc-300">
        {valOrNa(stats?.codecName)} · {valOrNa(stats?.availableOutgoingBitrateKbps, 'k')}
      </dd>
    </dl>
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
  const localParticipant = useRoomStore(selectLocalParticipant);

  if (!open) return null;

  return (
    <aside
      aria-label="Connection diagnostics"
      className="ct-scroller flex h-full w-full flex-col gap-3 overflow-y-auto border-l border-white/10 bg-[#0e0e16] p-4 sm:w-84 shrink-0"
    >
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Activity className="h-4 w-4 text-violet-400" aria-hidden="true" />
          <h2 className="text-sm font-semibold text-zinc-100">Connection Diagnostics</h2>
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
        <dl className="grid grid-cols-2 gap-x-3 gap-y-1.5 text-[11px]">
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
      <ChannelStatsCard title="Movie / Screen Stream (WebRTC)" stats={mediaStats} />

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
