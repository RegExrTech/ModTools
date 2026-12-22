/**
 * Core PostLogger business logic (Devvit port of `logger.py`).
 *
 * All state lives directly on each user's public subreddit wiki page
 * (`wiki/<prefix>/<author>`, default `wiki/user_post_history/<author>`).
 * No Redis or external database is used.
 */

import { RECENT_POST_SYNC_LIMIT } from './config';
import {
  barePostId,
  formatWikiEntries,
  normalizeUsername,
  parseWikiEntries,
  sanitizeTitle,
  wikiPagePath,
} from './format';
import type { PostHistoryEntry } from './format';
import type { PostInfo, Services } from './services';
import { errorMessage } from './util';

export interface MergeResult {
  entries: PostHistoryEntry[];
  added: number;
  pruned: number;
}

export type LogPostResult =
  | { status: 'updated'; author: string; page: string; activeCount: number; added: number; pruned: number }
  | { status: 'unchanged'; author: string; page: string; activeCount: number }
  | { status: 'expired'; author: string; page: string }
  | { status: 'removed' }
  | { status: 'ignored-user'; author: string }
  | { status: 'deleted-author' }
  | { status: 'other-subreddit' };

export interface SyncRecentResult {
  scannedPosts: number;
  uniqueAuthors: number;
  updatedUsers: number;
  unchangedUsers: number;
  skippedPosts: number;
  failedUsers: number;
}

export type PruneUserResult =
  | { status: 'pruned'; author: string; page: string; activeCount: number; pruned: number }
  | { status: 'unchanged'; author: string; page: string; activeCount: number }
  | { status: 'not-found'; author: string; page: string }
  | { status: 'invalid-username' };

/**
 * Pure merge of existing wiki entries with one or more incoming posts:
 * - Drops entries strictly older than `retentionSeconds` (matching `logger.py`).
 * - Deduplicates by bare post ID so duplicate trigger deliveries are idempotent.
 * - Sorts chronologically oldest-first, matching `logger.py`'s append order.
 */
export function mergePostHistory(
  existing: readonly PostHistoryEntry[],
  incoming: readonly PostHistoryEntry[],
  nowSec: number,
  retentionSeconds: number,
): MergeResult {
  const cutoffSec = nowSec - retentionSeconds;
  const byId = new Map<string, PostHistoryEntry>();
  let pruned = 0;

  for (const entry of existing) {
    if (entry.createdSec < cutoffSec) {
      pruned += 1;
      continue;
    }
    const id = barePostId(entry.id);
    if (id && !byId.has(id)) {
      byId.set(id, { id, createdSec: entry.createdSec, title: entry.title });
    }
  }

  let added = 0;
  for (const post of incoming) {
    const id = barePostId(post.id);
    if (!id || post.createdSec < cutoffSec || byId.has(id)) {
      continue;
    }
    byId.set(id, {
      id,
      createdSec: Math.floor(post.createdSec),
      title: sanitizeTitle(post.title),
    });
    added += 1;
  }

  const entries = [...byId.values()].sort(
    (a, b) => a.createdSec - b.createdSec || a.id.localeCompare(b.id),
  );
  return { entries, added, pruned };
}

/**
 * Writes `content` to the canonical classic wiki (`v1`), and when enabled and
 * supported by the subreddit, mirrors the same page to the new Reddit wiki (`v2`)
 * so it is visible on both `old.reddit.com` and `www.reddit.com`/mobile apps.
 */
async function writeUserWikiPage(
  s: Services,
  page: string,
  content: string,
  reason: string,
): Promise<void> {
  await s.reddit.writeWikiPage(s.currentSub, page, content, { reason, wikiVersion: 'v1' });
  if (!s.config.syncNewWiki) {
    return;
  }
  try {
    if (await s.reddit.isWikiV2Enabled(s.currentSub)) {
      await s.reddit.writeWikiPage(s.currentSub, page, content, { reason, wikiVersion: 'v2' });
    }
  } catch (error) {
    // Classic wiki (v1) is canonical; log and continue if v2 mirroring fails.
    s.log.warn(`Could not mirror wiki/${page} to v2 on r/${s.currentSub}: ${errorMessage(error)}`);
  }
}

async function applyEntriesToUserWiki(
  s: Services,
  author: string,
  incoming: readonly PostHistoryEntry[],
  reason: string,
): Promise<{ changed: boolean; page: string; activeCount: number; added: number; pruned: number }> {
  const page = wikiPagePath(s.config.wikiPagePrefix, author);
  const existingContent = await s.reddit.getWikiPage(s.currentSub, page, 'v1');
  const existingEntries = existingContent === undefined ? [] : parseWikiEntries(existingContent);
  const merged = mergePostHistory(existingEntries, incoming, s.nowSec(), s.config.retentionSeconds);
  const formatted = formatWikiEntries(merged.entries);

  // Never create a brand-new empty wiki page if nothing survived the retention window.
  if (existingContent === undefined && merged.entries.length === 0) {
    return { changed: false, page, activeCount: 0, added: 0, pruned: 0 };
  }

  const changed =
    existingContent === undefined ? merged.entries.length > 0 : merged.added > 0 || merged.pruned > 0;

  if (changed) {
    await writeUserWikiPage(s, page, formatted, reason);
  }
  return {
    changed,
    page,
    activeCount: merged.entries.length,
    added: merged.added,
    pruned: merged.pruned,
  };
}

export interface LogPostOptions {
  /** Bypass `skipRemovedPosts` (used when a moderator explicitly logs a post). */
  ignoreRemovedSetting?: boolean;
  /** Bypass `ignoredUsers` (used when a moderator explicitly logs a post). */
  ignoreUserFilter?: boolean;
}

/**
 * Logs a single post to its author's `user_post_history/<author>` wiki page,
 * pruning any entries older than `retentionDays`.
 */
export async function logPost(
  s: Services,
  post: PostInfo,
  options: LogPostOptions = {},
): Promise<LogPostResult> {
  if (post.subredditName && post.subredditName.toLowerCase() !== s.currentSub) {
    return { status: 'other-subreddit' };
  }
  const author = normalizeUsername(post.authorName);
  if (!author) {
    return { status: 'deleted-author' };
  }
  if (!options.ignoreUserFilter && s.config.ignoredUsers.has(author)) {
    return { status: 'ignored-user', author };
  }
  if (
    !options.ignoreRemovedSetting &&
    s.config.skipRemovedPosts &&
    (post.removed || post.spam || post.deleted)
  ) {
    return { status: 'removed' };
  }

  const id = barePostId(post.id);
  const page = wikiPagePath(s.config.wikiPagePrefix, author);
  const cutoffSec = s.nowSec() - s.config.retentionSeconds;
  if (!id || post.createdAtSec < cutoffSec) {
    return { status: 'expired', author, page };
  }

  const entry: PostHistoryEntry = {
    id,
    createdSec: Math.floor(post.createdAtSec),
    title: sanitizeTitle(post.title),
  };
  const result = await applyEntriesToUserWiki(
    s,
    author,
    [entry],
    `PostLogger: recorded post ${id}`,
  );
  if (!result.changed) {
    return { status: 'unchanged', author, page: result.page, activeCount: result.activeCount };
  }
  return {
    status: 'updated',
    author,
    page: result.page,
    activeCount: result.activeCount,
    added: result.added,
    pruned: result.pruned,
  };
}

/**
 * Scans the subreddit's newest posts (default 20, matching `logger.py`) and
 * updates each author's post history wiki page in a single read/write pass per user.
 */
export async function syncRecentPosts(
  s: Services,
  limit = RECENT_POST_SYNC_LIMIT,
): Promise<SyncRecentResult> {
  const posts = await s.reddit.getNewPosts(s.currentSub, limit);
  const byAuthor = new Map<string, PostHistoryEntry[]>();
  let skippedPosts = 0;

  for (const post of posts) {
    if (post.subredditName && post.subredditName.toLowerCase() !== s.currentSub) {
      skippedPosts += 1;
      continue;
    }
    const author = normalizeUsername(post.authorName);
    if (!author || s.config.ignoredUsers.has(author)) {
      skippedPosts += 1;
      continue;
    }
    if (s.config.skipRemovedPosts && (post.removed || post.spam || post.deleted)) {
      skippedPosts += 1;
      continue;
    }
    const id = barePostId(post.id);
    if (!id) {
      skippedPosts += 1;
      continue;
    }
    const bucket = byAuthor.get(author) ?? [];
    bucket.push({
      id,
      createdSec: Math.floor(post.createdAtSec),
      title: sanitizeTitle(post.title),
    });
    byAuthor.set(author, bucket);
  }

  let updatedUsers = 0;
  let unchangedUsers = 0;
  let failedUsers = 0;

  for (const [author, entries] of byAuthor) {
    try {
      const result = await applyEntriesToUserWiki(
        s,
        author,
        entries,
        `PostLogger: synced recent posts (${entries.length})`,
      );
      if (result.changed) {
        updatedUsers += 1;
      } else {
        unchangedUsers += 1;
      }
    } catch (error) {
      failedUsers += 1;
      s.log.error(`Failed syncing post history for u/${author} on r/${s.currentSub}: ${errorMessage(error)}`);
    }
  }

  return {
    scannedPosts: posts.length,
    uniqueAuthors: byAuthor.size,
    updatedUsers,
    unchangedUsers,
    skippedPosts,
    failedUsers,
  };
}

/**
 * Prunes expired entries from a single user's wiki page on demand.
 */
export async function pruneUserHistory(
  s: Services,
  rawUsername: string,
): Promise<PruneUserResult> {
  const author = normalizeUsername(rawUsername);
  if (!author) {
    return { status: 'invalid-username' };
  }
  const page = wikiPagePath(s.config.wikiPagePrefix, author);
  const existingContent = await s.reddit.getWikiPage(s.currentSub, page, 'v1');
  if (existingContent === undefined) {
    return { status: 'not-found', author, page };
  }

  const existingEntries = parseWikiEntries(existingContent);
  const merged = mergePostHistory(existingEntries, [], s.nowSec(), s.config.retentionSeconds);
  const formatted = formatWikiEntries(merged.entries);

  if (merged.pruned === 0) {
    return { status: 'unchanged', author, page, activeCount: merged.entries.length };
  }

  await writeUserWikiPage(
    s,
    page,
    formatted,
    `PostLogger: pruned ${merged.pruned} expired post${merged.pruned === 1 ? '' : 's'}`,
  );
  return {
    status: 'pruned',
    author,
    page,
    activeCount: merged.entries.length,
    pruned: merged.pruned,
  };
}
