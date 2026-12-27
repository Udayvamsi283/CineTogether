export const DESKTOP_APP_ORIGIN = 'app://cinetogether';
export const DEV_RENDERER_ORIGIN = 'http://localhost:5173';

/**
 * Validates that IPC invocations originate strictly from CineTogether's own
 * packaged renderer or Vite dev origin (never arbitrary remote websites or frames).
 */
export function isTrustedIpcOrigin(senderUrl: string | undefined | null, isDev: boolean): boolean {
  if (!senderUrl) return false;
  try {
    const parsed = new URL(senderUrl);
    const origin = `${parsed.protocol}//${parsed.host}`;
    if (origin === DESKTOP_APP_ORIGIN) return true;
    if (isDev && origin === DEV_RENDERER_ORIGIN) return true;
    return false;
  } catch {
    return false;
  }
}

export function assertFiniteNonNegative(value: unknown, fieldName: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    throw new Error(`Invalid ${fieldName}: expected finite non-negative number.`);
  }
  return value;
}

export function assertFiniteRange(
  value: unknown,
  min: number,
  max: number,
  fieldName: string,
): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) {
    throw new Error(`Invalid ${fieldName}: expected number in [${min}, ${max}].`);
  }
  return value;
}

export function assertOpaqueHandleId(value: unknown): string {
  if (typeof value !== 'string' || !/^nf-[0-9a-f]{16,32}$/i.test(value)) {
    throw new Error('Invalid native file handle identifier.');
  }
  return value;
}
