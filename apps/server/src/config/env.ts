import 'dotenv/config';
import { z } from 'zod';
import { ROOM_LIMITS, SYNC_DEFAULTS } from '@cinetogether/shared';

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.coerce.number().int().min(0).max(65535).default(3001),
  HOST: z.string().default('0.0.0.0'),
  APP_ORIGIN: z.string().default('http://localhost:5173'),
  PUBLIC_URL: z.string().optional().default(''),
  RENDER_EXTERNAL_URL: z.string().optional().default(''),
  MAX_ROOMS: z.coerce.number().int().min(1).max(10000).default(200),
  DEFAULT_ROOM_CAPACITY: z.coerce
    .number()
    .int()
    .min(2)
    .max(ROOM_LIMITS.MAX_CONFIGURABLE_CAPACITY)
    .default(ROOM_LIMITS.DEFAULT_CAPACITY),
  ROOM_IDLE_TIMEOUT_MS: z.coerce.number().int().min(30_000).default(3_600_000),
  ROOM_MAX_LIFETIME_MS: z.coerce.number().int().min(60_000).default(43_200_000),
  RECONNECT_GRACE_PERIOD_MS: z.coerce.number().int().min(5_000).default(45_000),
  CLEANUP_INTERVAL_MS: z.coerce.number().int().min(5_000).default(60_000),
  SYNC_BROADCAST_INTERVAL_MS: z.coerce
    .number()
    .int()
    .min(1000)
    .max(10000)
    .default(SYNC_DEFAULTS.SERVER_SNAPSHOT_INTERVAL_MS),
  SCHEDULED_START_MIN_LEAD_MS: z.coerce
    .number()
    .int()
    .min(150)
    .default(SYNC_DEFAULTS.SCHEDULED_START_MIN_LEAD_MS),
  SCHEDULED_START_MAX_LEAD_MS: z.coerce
    .number()
    .int()
    .min(500)
    .default(SYNC_DEFAULTS.SCHEDULED_START_MAX_LEAD_MS),
  STUN_URLS: z
    .string()
    .default('stun:stun.l.google.com:19302,stun:stun1.l.google.com:19302'),
  TURN_PROVIDER: z.enum(['auto', 'none', 'coturn', 'metered']).default('auto'),
  TURN_URLS: z.string().default(''),
  TURN_SHARED_SECRET: z.string().default(''),
  TURN_CREDENTIAL_TTL_SECONDS: z.coerce.number().int().min(60).max(86400).default(3600),
  TURN_USERNAME: z.string().default(''),
  TURN_CREDENTIAL: z.string().default(''),
  METERED_APP_NAME: z.string().default(''),
  METERED_API_KEY: z.string().default(''),
  METERED_REGION: z.string().default(''),
  METERED_CACHE_TTL_SECONDS: z.coerce.number().int().min(30).max(3600).default(300),
  METERED_FETCH_TIMEOUT_MS: z.coerce.number().int().min(1000).max(15000).default(5000),
  LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error']).default('info'),
  ALLOW_DESKTOP_ORIGIN: z
    .string()
    .optional()
    .transform((v) => v !== 'false' && v !== '0'),
  TRUST_PROXY: z
    .string()
    .optional()
    .transform((v) => v === 'true' || v === '1'),
});

export type ServerConfig = z.infer<typeof envSchema>;

export function loadConfig(overrides?: Partial<Record<string, string>>): ServerConfig {
  const raw = { ...process.env, ...overrides };
  return envSchema.parse(raw);
}

export const config = loadConfig();
