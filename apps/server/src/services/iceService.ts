import crypto from 'node:crypto';
import type { IceServerConfig } from '@cinetogether/shared';
import type { ServerConfig } from '../config/env.js';

function parseCsvUrls(raw: string): string[] {
  return raw
    .split(',')
    .map((u) => u.trim())
    .filter(Boolean);
}

/**
 * Generates ICE server configuration for a participant session.
 * When TURN_SHARED_SECRET is configured, produces short-lived HMAC-SHA1
 * Coturn REST API credentials without exposing the shared secret to clients.
 */
export function buildIceServers(cfg: ServerConfig, participantId: string): IceServerConfig[] {
  const servers: IceServerConfig[] = [];
  const stunUrls = parseCsvUrls(cfg.STUN_URLS);
  if (stunUrls.length > 0) {
    servers.push({ urls: stunUrls });
  }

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

export function isTurnConfigured(cfg: ServerConfig): boolean {
  const turnUrls = parseCsvUrls(cfg.TURN_URLS);
  if (turnUrls.length === 0) return false;
  return Boolean(cfg.TURN_SHARED_SECRET || (cfg.TURN_USERNAME && cfg.TURN_CREDENTIAL));
}
