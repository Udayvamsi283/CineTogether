export interface ClockSyncSample {
  rttMs: number;
  offsetMs: number;
  recordedAtPerfMs: number;
}

export interface ClockSyncStats {
  offsetMs: number;
  rttMs: number | null;
  jitterMs: number | null;
  sampleCount: number;
  isSynchronized: boolean;
}

/**
 * NTP-inspired client/server clock synchronization engine.
 * Maps a monotonic client clock (performance.now()) to server Unix epoch time,
 * rejecting high-RTT outliers and favoring low-latency samples.
 */
export class ClockSyncEngine {
  private readonly samples: ClockSyncSample[] = [];
  private readonly maxSamples: number;
  private bestOffsetMs = 0;
  private bestRttMs: number | null = null;
  private jitterMs: number | null = null;
  private referencePerfMs: number | null = null;
  private referenceServerMs: number | null = null;

  constructor(maxSamples = 12) {
    this.maxSamples = maxSamples;
  }

  recordSample(params: {
    clientSendPerfMs: number;
    clientReceivePerfMs: number;
    serverReceiveMs: number;
    serverSendMs: number;
    clientReceiveEpochMs?: number;
  }): ClockSyncStats {
    const rttMs = Math.max(
      0,
      params.clientReceivePerfMs -
        params.clientSendPerfMs -
        Math.max(0, params.serverSendMs - params.serverReceiveMs),
    );

    // Estimate server time at the exact midpoint of the request/response round trip
    const serverMidpointMs = (params.serverReceiveMs + params.serverSendMs) / 2;
    const clientMidpointPerfMs = (params.clientSendPerfMs + params.clientReceivePerfMs) / 2;
    const impliedServerAtPerfZero = serverMidpointMs - clientMidpointPerfMs;

    const epochAtReceive = params.clientReceiveEpochMs ?? Date.now();
    const offsetMs =
      ((params.serverReceiveMs - (epochAtReceive - (params.clientReceivePerfMs - params.clientSendPerfMs))) +
        (params.serverSendMs - epochAtReceive)) /
      2;

    this.samples.push({
      rttMs,
      offsetMs: impliedServerAtPerfZero,
      recordedAtPerfMs: params.clientReceivePerfMs,
    });
    if (this.samples.length > this.maxSamples) {
      this.samples.shift();
    }

    this.recompute(offsetMs);
    return this.getStats();
  }

  private recompute(_latestWallOffsetMs: number): void {
    if (this.samples.length === 0) return;

    const sortedByRtt = [...this.samples].sort((a, b) => a.rttMs - b.rttMs);
    const minRtt = sortedByRtt[0]!.rttMs;
    const medianRtt = sortedByRtt[Math.floor(sortedByRtt.length / 2)]!.rttMs;

    // Reject RTT outliers above 2.5x min or 1.8x median (with small floor for localhost)
    const rttCeiling = Math.max(minRtt * 2.5, medianRtt * 1.8, 30);
    const filtered = sortedByRtt.filter((s) => s.rttMs <= rttCeiling);
    const pool = filtered.length > 0 ? filtered : sortedByRtt.slice(0, 3);

    // Use top lowest-RTT samples (weighted average favoring lowest RTT)
    const top = pool.slice(0, Math.min(5, pool.length));
    let weightedSum = 0;
    let weightTotal = 0;
    for (const sample of top) {
      const weight = 1 / Math.max(1, sample.rttMs);
      weightedSum += sample.offsetMs * weight;
      weightTotal += weight;
    }

    const serverAtPerfZero = weightedSum / weightTotal;
    const nowPerf = performance.now();

    // Smooth recalibration once synchronized to prevent sudden timeline discontinuities,
    // unless the offset shifted substantially (> 400ms, e.g. after sleep/reconnect).
    let nextServerAtPerfZero = serverAtPerfZero;
    if (this.referencePerfMs !== null && this.referenceServerMs !== null && this.samples.length >= 4) {
      const currentServerAtPerfZero = this.referenceServerMs - this.referencePerfMs;
      const delta = serverAtPerfZero - currentServerAtPerfZero;
      if (Math.abs(delta) <= 400) {
        nextServerAtPerfZero = currentServerAtPerfZero + delta * 0.35;
      }
    }

    this.referencePerfMs = nowPerf;
    this.referenceServerMs = nextServerAtPerfZero + nowPerf;
    this.bestRttMs = minRtt;
    this.bestOffsetMs = this.referenceServerMs - Date.now();

    if (this.samples.length >= 2) {
      const rtts = pool.map((s) => s.rttMs);
      const mean = rtts.reduce((acc, v) => acc + v, 0) / rtts.length;
      const variance = rtts.reduce((acc, v) => acc + (v - mean) ** 2, 0) / rtts.length;
      this.jitterMs = Math.sqrt(variance);
    }
  }

  estimateServerNow(nowPerfMs = performance.now()): number {
    if (this.referencePerfMs !== null && this.referenceServerMs !== null) {
      return this.referenceServerMs + (nowPerfMs - this.referencePerfMs);
    }
    return Date.now();
  }

  serverTimeToLocalPerfNow(targetServerMs: number, nowPerfMs = performance.now()): number {
    const estimatedServerNow = this.estimateServerNow(nowPerfMs);
    return nowPerfMs + (targetServerMs - estimatedServerNow);
  }

  reset(): void {
    this.samples.length = 0;
    this.bestOffsetMs = 0;
    this.bestRttMs = null;
    this.jitterMs = null;
    this.referencePerfMs = null;
    this.referenceServerMs = null;
  }

  getStats(): ClockSyncStats {
    return {
      offsetMs: Math.round(this.bestOffsetMs),
      rttMs: this.bestRttMs !== null ? Math.round(this.bestRttMs) : null,
      jitterMs: this.jitterMs !== null ? Math.round(this.jitterMs) : null,
      sampleCount: this.samples.length,
      isSynchronized: this.samples.length > 0,
    };
  }
}
