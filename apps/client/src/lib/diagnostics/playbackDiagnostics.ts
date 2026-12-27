import type { ClockSyncStats } from '@/lib/synchronization/clockSync';
import type { RtcChannelStats } from '@/lib/webrtc/PeerConnectionManager';

export type PlaybackDiagnosticEventType =
  | 'play'
  | 'playing'
  | 'pause'
  | 'waiting'
  | 'stalled'
  | 'seeking'
  | 'seeked'
  | 'loadedmetadata'
  | 'loadeddata'
  | 'canplay'
  | 'canplaythrough'
  | 'ratechange'
  | 'ended'
  | 'error'
  | 'source_change'
  | 'video_mount'
  | 'video_unmount'
  | 'probe_start'
  | 'probe_complete'
  | 'probe_error'
  | 'capture_start'
  | 'capture_complete'
  | 'incoming_state'
  | 'outgoing_command'
  | 'scheduled_action'
  | 'soft_correction'
  | 'hard_seek'
  | 'buffering_report'
  | 'buffering_room_pause'
  | 'buffering_room_resume'
  | 'native_test_toggle';

export interface PlaybackDiagnosticEntry {
  id: number;
  event: PlaybackDiagnosticEventType;
  wallTimeIso: string;
  localPerfMs: number;
  estimatedServerMs: number | null;
  revision: number | null;
  mediaGeneration: number | null;
  currentTime: number | null;
  expectedPosition: number | null;
  driftMs: number | null;
  playbackRate: number | null;
  paused: boolean | null;
  seeking: boolean | null;
  readyState: number | null;
  networkState: number | null;
  bufferedRanges: string[];
  totalVideoFrames: number | null;
  droppedVideoFrames: number | null;
  reason: string;
}

const MAX_DIAGNOSTIC_ENTRIES = 400;

function readBufferedRanges(video: HTMLVideoElement | null): string[] {
  if (!video) return [];
  const ranges: string[] = [];
  try {
    for (let i = 0; i < video.buffered.length; i += 1) {
      ranges.push(
        `${video.buffered.start(i).toFixed(2)}-${video.buffered.end(i).toFixed(2)}`,
      );
    }
  } catch {
    // Ignore detached element edge cases
  }
  return ranges;
}

function readVideoQuality(video: HTMLVideoElement | null): {
  totalVideoFrames: number | null;
  droppedVideoFrames: number | null;
} {
  if (!video || typeof video.getVideoPlaybackQuality !== 'function') {
    return { totalVideoFrames: null, droppedVideoFrames: null };
  }
  try {
    const q = video.getVideoPlaybackQuality();
    return {
      totalVideoFrames: Number.isFinite(q.totalVideoFrames) ? q.totalVideoFrames : null,
      droppedVideoFrames: Number.isFinite(q.droppedVideoFrames) ? q.droppedVideoFrames : null,
    };
  } catch {
    return { totalVideoFrames: null, droppedVideoFrames: null };
  }
}

class PlaybackDiagnosticsLogger {
  private entries: PlaybackDiagnosticEntry[] = [];
  private nextId = 1;
  private listeners = new Set<() => void>();
  private notifyPending = false;

  record(params: {
    event: PlaybackDiagnosticEventType;
    video?: HTMLVideoElement | null;
    estimatedServerMs?: number | null;
    revision?: number | null;
    mediaGeneration?: number | null;
    expectedPosition?: number | null;
    driftMs?: number | null;
    reason: string;
  }): void {
    const video = params.video ?? null;
    const quality = readVideoQuality(video);

    const entry: PlaybackDiagnosticEntry = {
      id: this.nextId++,
      event: params.event,
      wallTimeIso: new Date().toISOString(),
      localPerfMs: Math.round(performance.now()),
      estimatedServerMs:
        params.estimatedServerMs !== undefined && params.estimatedServerMs !== null
          ? Math.round(params.estimatedServerMs)
          : null,
      revision: params.revision ?? null,
      mediaGeneration: params.mediaGeneration ?? null,
      currentTime:
        video && Number.isFinite(video.currentTime)
          ? Number(video.currentTime.toFixed(3))
          : null,
      expectedPosition:
        params.expectedPosition !== undefined && params.expectedPosition !== null
          ? Number(params.expectedPosition.toFixed(3))
          : null,
      driftMs:
        params.driftMs !== undefined && params.driftMs !== null
          ? Math.round(params.driftMs)
          : null,
      playbackRate:
        video && Number.isFinite(video.playbackRate)
          ? Number(video.playbackRate.toFixed(3))
          : null,
      paused: video ? Boolean(video.paused) : null,
      seeking: video ? Boolean(video.seeking) : null,
      readyState: video ? video.readyState : null,
      networkState: video ? video.networkState : null,
      bufferedRanges: readBufferedRanges(video),
      totalVideoFrames: quality.totalVideoFrames,
      droppedVideoFrames: quality.droppedVideoFrames,
      reason: params.reason,
    };

    this.entries.push(entry);
    if (this.entries.length > MAX_DIAGNOSTIC_ENTRIES) {
      this.entries.shift();
    }

    this.scheduleNotify();
  }

  private scheduleNotify(): void {
    if (this.notifyPending) return;
    this.notifyPending = true;
    const flush = () => {
      this.notifyPending = false;
      for (const cb of this.listeners) cb();
    };
    if (typeof window !== 'undefined') {
      window.setTimeout(flush, 150);
    } else {
      flush();
    }
  }

  subscribe(cb: () => void): () => void {
    this.listeners.add(cb);
    return () => {
      this.listeners.delete(cb);
    };
  }

  getEntries(): readonly PlaybackDiagnosticEntry[] {
    return this.entries;
  }

  clear(): void {
    this.entries = [];
    for (const cb of this.listeners) cb();
  }

  buildExportReport(context: {
    roomId: string | null;
    viewingMode: string;
    mediaGeneration: number | null;
    nativePlaybackTest: boolean;
    pauseTogetherOnBuffering: boolean;
    turnConfigured?: boolean;
    turnProvider?: string;
    forceTurnRelay?: boolean;
    iceWarning?: string | null;
    clockSync: ClockSyncStats;
    communicationStats: RtcChannelStats | null;
    mediaStats: RtcChannelStats | null;
    fileMetadata: {
      fileName: string;
      fileSize: number;
      mimeType?: string;
      duration: number;
      width: number;
      height: number;
      container?: string;
      videoCodec?: string;
      videoProfile?: string;
      bitDepth?: number;
      chromaFormat?: string;
      frameRate?: number;
      hdrFormat?: string;
      audioCodec?: string;
      videoDecodable?: boolean | 'unknown';
      audioDecodable?: boolean | 'unknown';
      probeStatus?: string;
      errorCode?: string;
      probeDurationMs?: number | null;
      audioTrackCount?: number;
      subtitleTrackCount?: number;
    } | null;
  }): string {
    const summary = {
      exportedAt: new Date().toISOString(),
      userAgent: typeof navigator !== 'undefined' ? navigator.userAgent : 'unknown',
      secureContext: typeof window !== 'undefined' ? window.isSecureContext : false,
      roomSummary: {
        roomId: context.roomId,
        viewingMode: context.viewingMode,
        mediaGeneration: context.mediaGeneration,
        nativePlaybackTest: context.nativePlaybackTest,
        pauseTogetherOnBuffering: context.pauseTogetherOnBuffering,
        turnConfigured: context.turnConfigured ?? false,
        turnProvider: context.turnProvider ?? 'none',
        forceTurnRelay: context.forceTurnRelay ?? false,
        iceWarning: context.iceWarning ?? null,
      },
      localMediaMetadata: context.fileMetadata,
      clockSync: context.clockSync,
      webrtc: {
        communication: context.communicationStats,
        media: context.mediaStats,
      },
      eventCounts: this.countByEvent(),
      timeline: this.entries,
    };
    return JSON.stringify(summary, null, 2);
  }

  countByEvent(): Record<string, number> {
    const counts: Record<string, number> = {};
    for (const entry of this.entries) {
      counts[entry.event] = (counts[entry.event] ?? 0) + 1;
    }
    return counts;
  }
}

export const playbackDiagnostics = new PlaybackDiagnosticsLogger();
