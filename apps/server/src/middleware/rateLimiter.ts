export class TokenBucketRateLimiter {
  private readonly buckets = new Map<string, { tokens: number; lastRefill: number }>();

  constructor(
    private readonly capacity: number,
    private readonly refillPerSecond: number,
  ) {}

  consume(key: string, cost = 1): boolean {
    const now = Date.now();
    const existing = this.buckets.get(key);
    if (!existing) {
      this.buckets.set(key, {
        tokens: Math.max(0, this.capacity - cost),
        lastRefill: now,
      });
      return true;
    }

    const elapsedSec = (now - existing.lastRefill) / 1000;
    const refilled = Math.min(this.capacity, existing.tokens + elapsedSec * this.refillPerSecond);
    existing.lastRefill = now;

    if (refilled < cost) {
      existing.tokens = refilled;
      return false;
    }

    existing.tokens = refilled - cost;
    return true;
  }

  clearKey(key: string): void {
    this.buckets.delete(key);
  }
}
