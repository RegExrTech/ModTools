/**
 * Subreddit settings parsing and validation (matching `devvit.json`).
 */

export const SECONDS_PER_DAY = 24 * 60 * 60;
export const DEFAULT_RETENTION_DAYS = 7;
export const MIN_RETENTION_DAYS = 1;
export const MAX_RETENTION_DAYS = 3650;
export const DEFAULT_WIKI_PREFIX = 'user_post_history';
export const RECENT_POST_SYNC_LIMIT = 20;

export const SUBREDDIT_SETTING = {
  retentionDays: 'retentionDays',
  wikiPagePrefix: 'wikiPagePrefix',
  skipRemovedPosts: 'skipRemovedPosts',
  ignoredUsers: 'ignoredUsers',
  syncNewWiki: 'syncNewWiki',
} as const;

export type SettingsValues = Record<string, unknown>;

export interface SubredditConfig {
  retentionDays: number;
  retentionSeconds: number;
  wikiPagePrefix: string;
  skipRemovedPosts: boolean;
  ignoredUsers: ReadonlySet<string>;
  syncNewWiki: boolean;
}

const WIKI_PREFIX_RE = /^[a-z0-9][a-z0-9_/-]*$/i;

/** Strips surrounding whitespace and slashes and lowercases a wiki page prefix. */
export function normalizeWikiPrefix(raw: string): string {
  return raw.trim().replace(/^\/+|\/+$/g, '').toLowerCase();
}

/** Validates the `retentionDays` setting. Returns an error message or undefined if valid. */
export function validateRetentionDays(value: unknown): string | undefined {
  const num = typeof value === 'number' ? value : typeof value === 'string' && value.trim() !== '' ? Number(value) : NaN;
  if (!Number.isFinite(num) || num < MIN_RETENTION_DAYS || num > MAX_RETENTION_DAYS) {
    return `Enter a number of days between ${MIN_RETENTION_DAYS} and ${MAX_RETENTION_DAYS}.`;
  }
  return undefined;
}

/** Validates the `wikiPagePrefix` setting. Returns an error message or undefined if valid. */
export function validateWikiPrefix(value: unknown): string | undefined {
  const normalized = normalizeWikiPrefix(typeof value === 'string' ? value : '');
  if (!normalized) {
    return 'Wiki page prefix cannot be empty (default: user_post_history).';
  }
  if (normalized.length > 64) {
    return 'Wiki page prefix must be 64 characters or fewer.';
  }
  if (!WIKI_PREFIX_RE.test(normalized) || normalized.includes('..') || normalized.includes('//')) {
    return 'Use only letters, numbers, underscores, hyphens, and single slashes.';
  }
  if (normalized === 'config' || normalized.startsWith('config/')) {
    return 'Wiki paths under config/ are reserved by Reddit.';
  }
  return undefined;
}

/** Parses a comma/newline/whitespace-separated username list into lowercase names. */
export function parseIgnoredUsers(raw: unknown): Set<string> {
  const users = new Set<string>();
  if (typeof raw !== 'string') {
    return users;
  }
  for (const token of raw.split(/[\s,]+/)) {
    const cleaned = token.trim().replace(/^\/?u\//i, '').toLowerCase();
    if (cleaned && /^[a-z0-9_-]{1,30}$/.test(cleaned)) {
      users.add(cleaned);
    }
  }
  return users;
}

function asBoolean(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

/** Converts raw Devvit settings values into a validated `SubredditConfig`. */
export function parseSubredditConfig(values: SettingsValues): SubredditConfig {
  const rawDays = values[SUBREDDIT_SETTING.retentionDays];
  const retentionDays =
    validateRetentionDays(rawDays) === undefined
      ? typeof rawDays === 'number'
        ? rawDays
        : Number(rawDays)
      : DEFAULT_RETENTION_DAYS;

  const rawPrefix = values[SUBREDDIT_SETTING.wikiPagePrefix];
  const wikiPagePrefix =
    validateWikiPrefix(rawPrefix) === undefined
      ? normalizeWikiPrefix(String(rawPrefix))
      : DEFAULT_WIKI_PREFIX;

  return {
    retentionDays,
    retentionSeconds: Math.round(retentionDays * SECONDS_PER_DAY),
    wikiPagePrefix,
    skipRemovedPosts: asBoolean(values[SUBREDDIT_SETTING.skipRemovedPosts], true),
    ignoredUsers: parseIgnoredUsers(values[SUBREDDIT_SETTING.ignoredUsers]),
    syncNewWiki: asBoolean(values[SUBREDDIT_SETTING.syncNewWiki], true),
  };
}
