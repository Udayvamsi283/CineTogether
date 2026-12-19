import crypto from 'node:crypto';
import { z } from 'zod';
import type {
  IceConfigurationPayload,
  IceServerConfig,
  TurnProviderKind,
} from '@cinetogether/shared';
import type { ServerConfig } from '../config/env.js';
import { logger } from '../utils/logger.js';

const meteredResponseSchema = z.array(
  z.object({
    urls: z.union([z.string().min(1), z.array(z.string().min(1)).min(1)]),
    username: z.string().optional(),
    credential: z.string().optional(),
  }),
);

function parseCsvUrls(raw: string): string[] {
  return raw
    .split(',')
    .map((u) => u.trim())
    .filter(Boolean);
}

function hasCoturnConfig(cfg: ServerConfig): boolean {
  const turnUrls = parseCsvUrls(cfg.TURN_URLS);
  if (turnUrls.length === 0) return false;
  return Boolean(cfg.TURN_SHARED_SECRET || (cfg.TURN_USERNAME && cfg.TURN_CREDENTIAL));
}

function hasMeteredConfig(cfg: ServerConfig): boolean {
  return Boolean(cfg.METERED_APP_NAME.trim() && cfg.METERED_API_KEY.trim());
}

export function resolveTurnProvider(cfg: ServerConfig): TurnProviderKind {
  switch (cfg.TURN_PROVIDER) {
    case 'none':
      return 'none';
    case 'coturn':
      return hasCoturnConfig(cfg) ? 'coturn' : 'none';
    case 'metered':
      return hasMeteredConfig(cfg) ? 'metered' : 'none';
    case 'auto':
    default:
      if (hasCoturnConfig(cfg)) return 'coturn';
      if (hasMeteredConfig(cfg)) return 'metered';
      return 'none';
  }
}

export function isTurnConfigured(cfg: ServerConfig): boolean {
  return resolveTurnProvider(cfg) !== 'none';
}

export function buildStunServers(cfg: ServerConfig): IceServerConfig[] {
  const stunUrls = parseCsvUrls(cfg.STUN_URLS);
  return stunUrls.length > 0 ? [{ urls: stunUrls }] : [];
}

/**
 * Synchronous STUN + Coturn ICE server builder (used when Coturn or STUN-only is active).
 */
export function buildIceServers(cfg: ServerConfig, participantId: string): IceServerConfig[] {
  const servers = buildStunServers(cfg);
  const turnUrls = parseCsvUrls(cfg.TURN_URLS);

  if (turnUrls.length > 0) {
    if (cfg.TURN_SHARED_SECRET) {
      const expiresAtUnix = Math.floor(Date.now() / 1000) + cfg.TURN_CREDENTIAL_TTL_SECONDS;
      const username = `${expiresAtUnix}:${participantId}`;
      const credential = crypto
        .createHmac('sha1', cfg.TURN_SHARED_SECRET)
        .update(username)
        .digest('base64');
      servers.push({
        urls: turnUrls,
        username,
        credential,
      });
    } else if (cfg.TURN_USERNAME && cfg.TURN_CREDENTIAL) {
      servers.push({
        urls: turnUrls,
        username: cfg.TURN_USERNAME,
        credential: cfg.TURN_CREDENTIAL,
      });
    }
  }

  return servers;
}

function hasTurnEntry(servers: IceServerConfig[]): boolean {
  return servers.some((s) => {
    const list = Array.isArray(s.urls) ? s.urls : [s.urls];
    return list.some((u) => /^turns?:/i.test(u));
  });
}

export class IceServerService {
  private cachedMeteredServers: IceServerConfig[] | null = null;
  private cacheExpiresAt = 0;
  private failureCooldownUntil = 0;
  private lastWarning: string | undefined;
  private inFlightMeteredFetch: Promise<{
    servers: IceServerConfig[];
    warning?: string;
  }> | null = null;

  constructor(
    private readonly cfg: ServerConfig,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  getProvider(): TurnProviderKind {
    return resolveTurnProvider(this.cfg);
  }

  getStunServerCount(): number {
    return parseCsvUrls(this.cfg.STUN_URLS).length;
  }

  clearCache(): void {
    this.cachedMeteredServers = null;
    this.cacheExpiresAt = 0;
    this.failureCooldownUntil = 0;
    this.lastWarning = undefined;
  }

  async getIceConfiguration(participantId: string): Promise<IceConfigurationPayload> {
    const provider = this.getProvider();
    const stunServers = buildStunServers(this.cfg);

    if (provider === 'none') {
      const warning =
        this.cfg.TURN_PROVIDER === 'metered'
          ? 'TURN_PROVIDER=metered is set, but METERED_APP_NAME or METERED_API_KEY is missing. Using STUN-only.'
          : this.cfg.TURN_PROVIDER === 'coturn'
            ? 'TURN_PROVIDER=coturn is set, but TURN_URLS or Coturn credentials are missing. Using STUN-only.'
            : undefined;
      return {
        iceServers: stunServers,
        turnConfigured: false,
        turnProvider: 'none',
        iceWarning: warning,
      };
    }

    if (provider === 'coturn') {
      const servers = buildIceServers(this.cfg, participantId);
      return {
        iceServers: servers,
        turnConfigured: hasTurnEntry(servers),
        turnProvider: 'coturn',
      };
    }

    // provider === 'metered'
    const meteredResult = await this.getMeteredIceServers();
    if (meteredResult.servers.length === 0) {
      return {
        iceServers: stunServers,
        turnConfigured: false,
        turnProvider: 'metered',
        iceWarning:
          meteredResult.warning ??
          'Managed TURN credentials are temporarily unavailable; falling back to STUN-only discovery.',
      };
    }

    // Include configured STUN servers alongside Metered's returned STUN/TURN entries
    const merged = [...meteredResult.servers];
    for (const stun of stunServers) {
      merged.push(stun);
    }

    return {
      iceServers: merged,
      turnConfigured: hasTurnEntry(merged),
      turnProvider: 'metered',
      iceWarning: meteredResult.warning,
    };
  }

  private async getMeteredIceServers(): Promise<{
    servers: IceServerConfig[];
    warning?: string;
  }> {
    const now = Date.now();
    if (this.cachedMeteredServers && now < this.cacheExpiresAt) {
      return { servers: this.cachedMeteredServers, warning: this.lastWarning };
    }

    if (now < this.failureCooldownUntil) {
      return {
        servers: this.cachedMeteredServers ?? [],
        warning:
          this.lastWarning ??
          'Managed TURN provider recently failed; using cached/STUN fallback briefly.',
      };
    }

    if (this.inFlightMeteredFetch) {
      return this.inFlightMeteredFetch;
    }

    this.inFlightMeteredFetch = this.fetchMeteredCredentials().finally(() => {
      this.inFlightMeteredFetch = null;
    });

    return this.inFlightMeteredFetch;
  }

  private async fetchMeteredCredentials(): Promise<{
    servers: IceServerConfig[];
    warning?: string;
  }> {
    const appName = this.cfg.METERED_APP_NAME.trim();
    const apiKey = this.cfg.METERED_API_KEY.trim();
    const region = this.cfg.METERED_REGION.trim();

    const params = new URLSearchParams({ apiKey });
    if (region) {
      params.set('region', region);
    }
    const url = `https://${encodeURIComponent(appName)}.metered.live/api/v1/turn/credentials?${params.toString()}`;

    try {
      const response = await this.fetchImpl(url, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(this.cfg.METERED_FETCH_TIMEOUT_MS),
      });

      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }

      const rawJson: unknown = await response.json();
      const parsed = meteredResponseSchema.safeParse(rawJson);
      if (!parsed.success || parsed.data.length === 0) {
        throw new Error('Malformed ICE server array returned by Metered API');
      }

      const servers: IceServerConfig[] = parsed.data.map((entry) => ({
        urls: entry.urls,
        ...(entry.username ? { username: entry.username } : {}),
        ...(entry.credential ? { credential: entry.credential } : {}),
      }));

      if (!hasTurnEntry(servers)) {
        const warning =
          'Metered API responded without any TURN relay URLs (check quota or plan limits); falling back to STUN-only.';
        logger.warn(warning, { appName });
        this.failureCooldownUntil = Date.now() + 15_000;
        this.lastWarning = warning;
        return { servers, warning };
      }

      this.cachedMeteredServers = servers;
      this.cacheExpiresAt = Date.now() + this.cfg.METERED_CACHE_TTL_SECONDS * 1000;
      this.failureCooldownUntil = 0;
      this.lastWarning = undefined;
      logger.info('Refreshed Metered TURN ICE configuration', {
        appName,
        serverCount: servers.length,
        ttlSeconds: this.cfg.METERED_CACHE_TTL_SECONDS,
      });

      return { servers };
    } catch (err) {
      // Never log the full URL or API key
      const reason = err instanceof Error ? err.message : 'Unknown error';
      const warning = `Failed to retrieve Metered TURN credentials (${reason}). Falling back to STUN-only direct discovery.`;
      logger.warn('Metered TURN credential retrieval failed', {
        appName,
        reason,
      });
      this.failureCooldownUntil = Date.now() + 15_000;
      this.lastWarning = warning;
      return {
        servers: this.cachedMeteredServers ?? [],
        warning,
      };
    }
  }
}
