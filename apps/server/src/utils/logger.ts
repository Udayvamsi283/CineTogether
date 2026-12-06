import { config } from '../config/env.js';

type LogLevel = 'debug' | 'info' | 'warn' | 'error';

const LEVEL_PRIORITY: Record<LogLevel, number> = {
  debug: 0,
  info: 1,
  warn: 2,
  error: 3,
};

function shouldLog(level: LogLevel): boolean {
  return LEVEL_PRIORITY[level] >= LEVEL_PRIORITY[config.LOG_LEVEL];
}

function formatEntry(level: LogLevel, message: string, meta?: Record<string, unknown>): string {
  const payload: Record<string, unknown> = {
    ts: new Date().toISOString(),
    level,
    msg: message,
  };
  if (meta) {
    // Strip any accidental secret fields before logging
    for (const [k, v] of Object.entries(meta)) {
      if (
        k.toLowerCase().includes('token') ||
        k.toLowerCase().includes('secret') ||
        k.toLowerCase().includes('password') ||
        k.toLowerCase().includes('credential')
      ) {
        payload[k] = '[REDACTED]';
      } else {
        payload[k] = v;
      }
    }
  }
  return JSON.stringify(payload);
}

export const logger = {
  debug(message: string, meta?: Record<string, unknown>): void {
    if (shouldLog('debug')) console.debug(formatEntry('debug', message, meta));
  },
  info(message: string, meta?: Record<string, unknown>): void {
    if (shouldLog('info')) console.info(formatEntry('info', message, meta));
  },
  warn(message: string, meta?: Record<string, unknown>): void {
    if (shouldLog('warn')) console.warn(formatEntry('warn', message, meta));
  },
  error(message: string, meta?: Record<string, unknown>): void {
    if (shouldLog('error')) console.error(formatEntry('error', message, meta));
  },
};
