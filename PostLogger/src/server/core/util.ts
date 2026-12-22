/**
 * Small platform-independent helpers used across core and adapter modules.
 */

export function errorMessage(error: unknown): string {
  if (error instanceof Error) {
    return error.message || error.name;
  }
  return typeof error === 'string' ? error : String(error);
}

export function truncate(text: string, maxLength: number): string {
  if (text.length <= maxLength) {
    return text;
  }
  return `${text.slice(0, Math.max(0, maxLength - 1))}…`;
}

/**
 * Normalizes a timestamp from Devvit event payloads (epoch ms, epoch s, Date,
 * or ISO string) into integer UTC epoch seconds.
 */
export function normalizeEpochSeconds(value: unknown, fallbackSec: number): number {
  if (value instanceof Date) {
    const ms = value.getTime();
    return Number.isFinite(ms) ? Math.floor(ms / 1000) : fallbackSec;
  }
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
    return value >= 1e11 ? Math.floor(value / 1000) : Math.floor(value);
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) {
      return fallbackSec;
    }
    if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
      const parsed = Number(trimmed);
      if (Number.isFinite(parsed) && parsed > 0) {
        return parsed >= 1e11 ? Math.floor(parsed / 1000) : Math.floor(parsed);
      }
    }
    const ms = Date.parse(trimmed);
    if (Number.isFinite(ms)) {
      return Math.floor(ms / 1000);
    }
  }
  return fallbackSec;
}
