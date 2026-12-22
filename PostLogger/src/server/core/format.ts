/**
 * Pure formatting and parsing for `user_post_history/<author>` wiki pages.
 *
 * Preserves the exact markdown format written by the legacy `logger.py`:
 *   [<sanitized title>](https://redd.it/<bare_id>) - <ctime>
 * separated by blank lines (`\n\n`), so existing wiki pages are read and
 * updated seamlessly with zero data migration.
 */

import { normalizeWikiPrefix } from './config';

export interface PostHistoryEntry {
  /** Bare base36 post ID without `t3_` prefix (e.g. `1abc2de`). */
  id: string;
  /** Post creation time in UTC epoch seconds. */
  createdSec: number;
  /** Printable-ASCII post title with quotes removed. */
  title: string;
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;
const MONTH_INDEX = new Map<string, number>(MONTHS.map((name, idx) => [name.toLowerCase(), idx]));

const USERNAME_RE = /^[a-z0-9_-]{1,30}$/;
const POST_ID_RE = /^[a-z0-9]+$/;

/**
 * Matches one wiki history line. Uses a greedy title group `(.*)` anchored from
 * the right so bracketed post titles like `[USA-CA] [H] GPU [W] PayPal` parse cleanly.
 */
const WIKI_LINE_RE = /^\[(.*)\]\(https?:\/\/(?:www\.)?redd\.it\/([a-z0-9]+)\)\s*-\s*(.+)$/i;

/**
 * Matches Python `time.ctime` output (`Tue Dec  1 08:05:09 2026`), tolerating
 * single-space normalization (`Tue Dec 1 ...`) and an optional trailing `UTC`.
 */
const CTIME_RE = /^(?:[A-Za-z]{3}\s+)?([A-Za-z]{3})\s+(\d{1,2})\s+(\d{2}):(\d{2}):(\d{2})\s+(\d{4})(?:\s+UTC)?$/;

/** Strips an optional `t3_` prefix and lowercases a Reddit post ID. */
export function barePostId(id: string): string {
  return id.trim().replace(/^t3_/i, '').toLowerCase();
}

/** Ensures a Reddit post ID carries the `t3_` fullname prefix. */
export function postFullname(id: string): string {
  const bare = barePostId(id);
  return bare && POST_ID_RE.test(bare) ? `t3_${bare}` : '';
}

/** Normalizes a Reddit username, returning undefined for `[deleted]` or invalid input. */
export function normalizeUsername(raw: unknown): string | undefined {
  if (typeof raw !== 'string') {
    return undefined;
  }
  const cleaned = raw.trim().replace(/^\/?u\//i, '').toLowerCase();
  if (!cleaned || cleaned === '[deleted]' || !USERNAME_RE.test(cleaned)) {
    return undefined;
  }
  return cleaned;
}

/** Builds the subreddit wiki page path for a user (default: `user_post_history/<user>`). */
export function wikiPagePath(prefix: string, username: string): string {
  return `${normalizeWikiPrefix(prefix)}/${username.toLowerCase()}`;
}

/**
 * Matches `logger.py`'s title sanitization: keeps printable ASCII characters
 * and strips single and double quotes, collapsing tabs/newlines to spaces so
 * each entry stays on one markdown line. Falls back to `(untitled)` if empty.
 */
export function sanitizeTitle(title: string): string {
  let out = '';
  for (const ch of title) {
    const code = ch.charCodeAt(0);
    if (code >= 0x20 && code <= 0x7e) {
      if (ch !== "'" && ch !== '"') {
        out += ch;
      }
    } else if (ch === '\t' || ch === '\n' || ch === '\r') {
      out += ' ';
    }
  }
  const trimmed = out.trim();
  return trimmed || '(untitled)';
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

/**
 * Formats UTC epoch seconds identically to Python's `time.ctime()` in UTC
 * (for example `Mon Dec  1 08:05:09 2025` or `Tue Dec 22 15:00:07 2026`).
 */
export function formatCtimeUtc(epochSeconds: number): string {
  const date = new Date(Math.floor(epochSeconds) * 1000);
  const weekday = WEEKDAYS[date.getUTCDay()] ?? 'Thu';
  const month = MONTHS[date.getUTCMonth()] ?? 'Jan';
  const day = String(date.getUTCDate()).padStart(2, ' ');
  const hh = pad2(date.getUTCHours());
  const mm = pad2(date.getUTCMinutes());
  const ss = pad2(date.getUTCSeconds());
  const year = String(date.getUTCFullYear()).padStart(4, '0');
  return `${weekday} ${month} ${day} ${hh}:${mm}:${ss} ${year}`;
}

/**
 * Parses a Python `time.ctime()` string as UTC epoch seconds (with ISO-8601 fallback).
 */
export function parseCtimeUtc(raw: string): number | undefined {
  const trimmed = raw.trim();
  const match = CTIME_RE.exec(trimmed);
  if (match) {
    const [, monthStr, dayStr, hourStr, minStr, secStr, yearStr] = match;
    const month = MONTH_INDEX.get((monthStr ?? '').toLowerCase());
    const day = Number(dayStr);
    const hour = Number(hourStr);
    const minute = Number(minStr);
    const second = Number(secStr);
    const year = Number(yearStr);
    if (
      month === undefined ||
      day < 1 ||
      day > 31 ||
      hour > 23 ||
      minute > 59 ||
      second > 59
    ) {
      return undefined;
    }
    const ms = Date.UTC(year, month, day, hour, minute, second);
    const check = new Date(ms);
    // Reject calendar rollovers such as Feb 30.
    if (
      check.getUTCFullYear() !== year ||
      check.getUTCMonth() !== month ||
      check.getUTCDate() !== day
    ) {
      return undefined;
    }
    return Math.floor(ms / 1000);
  }

  if (/^\d{4}-\d{2}-\d{2}/.test(trimmed)) {
    const ms = Date.parse(trimmed);
    if (Number.isFinite(ms)) {
      return Math.floor(ms / 1000);
    }
  }
  return undefined;
}

/** Formats a single post history entry in `logger.py`'s markdown format. */
export function formatWikiEntry(entry: PostHistoryEntry): string {
  return `[${entry.title}](https://redd.it/${entry.id}) - ${formatCtimeUtc(entry.createdSec)}`;
}

/** Renders a user's full `user_post_history/<author>` wiki page content. */
export function formatWikiEntries(entries: readonly PostHistoryEntry[]): string {
  return entries.map(formatWikiEntry).join('\n\n');
}

/**
 * Parses existing entries from a `user_post_history/<author>` wiki page.
 * Blank or unparseable lines are safely skipped.
 */
export function parseWikiEntries(markdown: string): PostHistoryEntry[] {
  const entries: PostHistoryEntry[] = [];
  for (const rawLine of markdown.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) {
      continue;
    }
    const match = WIKI_LINE_RE.exec(line);
    if (!match) {
      continue;
    }
    const title = match[1] ?? '';
    const id = (match[2] ?? '').toLowerCase();
    const createdSec = parseCtimeUtc(match[3] ?? '');
    if (!id || createdSec === undefined) {
      continue;
    }
    entries.push({ id, createdSec, title });
  }
  return entries;
}
