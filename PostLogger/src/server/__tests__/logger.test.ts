import assert from 'node:assert/strict';
import test from 'node:test';

import { SECONDS_PER_DAY } from '../core/config';
import { formatWikiEntries } from '../core/format';
import { logPost, mergePostHistory, pruneUserHistory, syncRecentPosts } from '../core/logger';
import type { PostInfo } from '../core/services';
import { createTestHarness } from './fakes';

const NOW = 1_797_951_607; // Tue Dec 22 15:00:07 2026 UTC
const SEVEN_DAYS = 7 * SECONDS_PER_DAY;

function makePost(overrides: Partial<PostInfo> = {}): PostInfo {
  return {
    id: 't3_post1',
    title: '[USA-CA] [H] GPU [W] PayPal',
    authorName: 'Alice',
    createdAtSec: NOW - 60,
    removed: false,
    spam: false,
    deleted: false,
    subredditName: 'TestSub',
    ...overrides,
  };
}

test('mergePostHistory prunes expired entries, deduplicates by ID, and sorts oldest-first', () => {
  const existing = [
    { id: 'old1', createdSec: NOW - SEVEN_DAYS - 1, title: 'Expired Post' },
    { id: 'edge1', createdSec: NOW - SEVEN_DAYS, title: 'Right On Boundary' },
    { id: 'mid1', createdSec: NOW - 3600, title: 'Existing Recent' },
  ];
  const incoming = [
    { id: 't3_mid1', createdSec: NOW - 3600, title: 'Duplicate With Different Title' },
    { id: 't3_new2', createdSec: NOW - 10, title: 'New "Post" \'2\' 🔥' },
    { id: 't3_new1', createdSec: NOW - 100, title: 'Earlier New Post' },
    { id: 't3_too_old', createdSec: NOW - SEVEN_DAYS - 100, title: 'Expired Incoming' },
  ];

  const merged = mergePostHistory(existing, incoming, NOW, SEVEN_DAYS);
  assert.equal(merged.pruned, 1);
  assert.equal(merged.added, 2);
  assert.deepEqual(merged.entries, [
    { id: 'edge1', createdSec: NOW - SEVEN_DAYS, title: 'Right On Boundary' },
    { id: 'mid1', createdSec: NOW - 3600, title: 'Existing Recent' },
    { id: 'new1', createdSec: NOW - 100, title: 'Earlier New Post' },
    { id: 'new2', createdSec: NOW - 10, title: 'New Post 2' },
  ]);
});

test('logPost creates a new user_post_history wiki page and appends subsequent posts', async () => {
  const { reddit, services } = createTestHarness({ nowSec: NOW });

  const r1 = await logPost(services, makePost({ id: 't3_aaa1', title: 'First "Post"', createdAtSec: NOW - 300 }));
  assert.deepEqual(r1, {
    status: 'updated',
    author: 'alice',
    page: 'user_post_history/alice',
    activeCount: 1,
    added: 1,
    pruned: 0,
  });

  const r2 = await logPost(services, makePost({ id: 't3_bbb2', title: "Second 'Post'", createdAtSec: NOW - 60 }));
  assert.deepEqual(r2, {
    status: 'updated',
    author: 'alice',
    page: 'user_post_history/alice',
    activeCount: 2,
    added: 1,
    pruned: 0,
  });

  const wiki = reddit.readWiki('testsub', 'user_post_history/alice', 'v1');
  assert.equal(
    wiki,
    formatWikiEntries([
      { id: 'aaa1', createdSec: NOW - 300, title: 'First Post' },
      { id: 'bbb2', createdSec: NOW - 60, title: 'Second Post' },
    ]),
  );

  // Duplicate trigger delivery is a no-op with zero extra writes.
  const writesBefore = reddit.wikiWrites.length;
  const r3 = await logPost(services, makePost({ id: 't3_bbb2', title: "Second 'Post'", createdAtSec: NOW - 60 }));
  assert.equal(r3.status, 'unchanged');
  assert.equal(reddit.wikiWrites.length, writesBefore);
});

test('logPost seamlessly reads and prunes existing legacy logger.py wiki pages', async () => {
  const { reddit, services } = createTestHarness({ nowSec: NOW });
  reddit.setWikiPage(
    'testsub',
    'user_post_history/alice',
    formatWikiEntries([
      { id: 'old99', createdSec: NOW - 10 * SECONDS_PER_DAY, title: 'Ten Days Ago' },
      { id: 'keep1', createdSec: NOW - 2 * SECONDS_PER_DAY, title: 'Two Days Ago' },
    ]),
  );

  const res = await logPost(services, makePost({ id: 't3_fresh1', title: 'Fresh Post', createdAtSec: NOW - 10 }));
  assert.deepEqual(res, {
    status: 'updated',
    author: 'alice',
    page: 'user_post_history/alice',
    activeCount: 2,
    added: 1,
    pruned: 1,
  });

  const wiki = reddit.readWiki('testsub', 'user_post_history/alice', 'v1');
  assert.ok(wiki && !wiki.includes('old99'));
  assert.ok(wiki && wiki.includes('keep1'));
  assert.ok(wiki && wiki.includes('fresh1'));
});

test('logPost respects skipRemovedPosts, ignoredUsers, deleted authors, expiry, and subreddit match', async () => {
  const { reddit, services } = createTestHarness({
    nowSec: NOW,
    settings: { ignoredUsers: 'AutoModerator', skipRemovedPosts: true },
  });

  assert.equal((await logPost(services, makePost({ subredditName: 'OtherSub' }))).status, 'other-subreddit');
  assert.equal((await logPost(services, makePost({ authorName: '[deleted]' }))).status, 'deleted-author');
  assert.equal((await logPost(services, makePost({ authorName: 'AutoModerator' }))).status, 'ignored-user');
  assert.equal((await logPost(services, makePost({ removed: true }))).status, 'removed');
  assert.equal((await logPost(services, makePost({ spam: true }))).status, 'removed');
  assert.equal((await logPost(services, makePost({ createdAtSec: NOW - 8 * SECONDS_PER_DAY }))).status, 'expired');
  assert.equal(reddit.wikiWrites.length, 0);

  // Moderator override logs a removed post from an ignored user if within retention window.
  const forced = await logPost(
    services,
    makePost({ id: 't3_mod1', authorName: 'AutoModerator', removed: true }),
    { ignoreRemovedSetting: true, ignoreUserFilter: true },
  );
  assert.equal(forced.status, 'updated');
  assert.ok(reddit.readWiki('testsub', 'user_post_history/automoderator', 'v1')?.includes('mod1'));
});

test('logPost logs removed posts when skipRemovedPosts is disabled', async () => {
  const { reddit, services } = createTestHarness({
    nowSec: NOW,
    settings: { skipRemovedPosts: false },
  });

  const res = await logPost(services, makePost({ id: 't3_rem1', removed: true }));
  assert.equal(res.status, 'updated');
  assert.ok(reddit.readWiki('testsub', 'user_post_history/alice', 'v1')?.includes('rem1'));
});

test('logPost mirrors to new Reddit wiki (v2) when enabled and survives v2 write errors', async () => {
  const { reddit, services, logs } = createTestHarness({ nowSec: NOW });
  reddit.wikiV2Enabled.add('testsub');

  const r1 = await logPost(services, makePost({ id: 't3_v2a', title: 'Dual Wiki Post', createdAtSec: NOW - 30 }));
  assert.equal(r1.status, 'updated');
  const v1 = reddit.readWiki('testsub', 'user_post_history/alice', 'v1');
  const v2 = reddit.readWiki('testsub', 'user_post_history/alice', 'v2');
  assert.ok(v1 && v1 === v2);

  // Non-fatal v2 error still updates v1 and logs a warning.
  reddit.failV2Writes = true;
  const r2 = await logPost(services, makePost({ id: 't3_v2b', title: 'Second Post', createdAtSec: NOW - 10 }));
  assert.equal(r2.status, 'updated');
  assert.ok(reddit.readWiki('testsub', 'user_post_history/alice', 'v1')?.includes('v2b'));
  assert.ok(!reddit.readWiki('testsub', 'user_post_history/alice', 'v2')?.includes('v2b'));
  assert.ok(logs.some((entry) => entry.level === 'warn' && entry.message.includes('v2')));
});

test('logPost skips v2 mirroring when syncNewWiki setting is false', async () => {
  const { reddit, services } = createTestHarness({
    nowSec: NOW,
    settings: { syncNewWiki: false },
  });
  reddit.wikiV2Enabled.add('testsub');

  await logPost(services, makePost({ id: 't3_v1only' }));
  assert.ok(reddit.readWiki('testsub', 'user_post_history/alice', 'v1')?.includes('v1only'));
  assert.equal(reddit.readWiki('testsub', 'user_post_history/alice', 'v2'), undefined);
});

test('syncRecentPosts batches multiple posts per author in chronological order and handles per-user errors', async () => {
  const { reddit, services } = createTestHarness({ nowSec: NOW });

  // Reddit /new returns newest first: Alice has two posts in the same batch.
  reddit.newPosts.set('testsub', [
    makePost({ id: 't3_a2', authorName: 'Alice', title: 'Alice Newer', createdAtSec: NOW - 100 }),
    makePost({ id: 't3_a1', authorName: 'Alice', title: 'Alice Older', createdAtSec: NOW - 500 }),
    makePost({ id: 't3_b1', authorName: 'Bob', title: 'Bob Post', createdAtSec: NOW - 200 }),
    makePost({ id: 't3_bad', authorName: 'FlakyUser', title: 'Will Fail', createdAtSec: NOW - 150 }),
    makePost({ id: 't3_del', authorName: '[deleted]', title: 'Deleted', createdAtSec: NOW - 120 }),
    makePost({ id: 't3_old', authorName: 'Carol', title: 'Old Never Tracked', createdAtSec: NOW - 10 * SECONDS_PER_DAY }),
  ]);
  reddit.failUsers.add('flakyuser');

  const summary = await syncRecentPosts(services);
  assert.deepEqual(summary, {
    scannedPosts: 6,
    uniqueAuthors: 4,
    updatedUsers: 2,
    unchangedUsers: 1, // Carol's single post was expired and she had no existing page
    skippedPosts: 1, // [deleted]
    failedUsers: 1, // FlakyUser
  });

  // Alice got both posts in oldest-first order in a single wiki edit!
  const aliceWrites = reddit.wikiWrites.filter((w) => w.page === 'user_post_history/alice');
  assert.equal(aliceWrites.length, 1);
  assert.equal(
    aliceWrites[0]?.content,
    formatWikiEntries([
      { id: 'a1', createdSec: NOW - 500, title: 'Alice Older' },
      { id: 'a2', createdSec: NOW - 100, title: 'Alice Newer' },
    ]),
  );
  assert.equal(reddit.readWiki('testsub', 'user_post_history/carol', 'v1'), undefined);
});

test('pruneUserHistory prunes expired entries, clears all-expired pages, and handles missing/clean pages', async () => {
  const { reddit, services } = createTestHarness({ nowSec: NOW });

  assert.equal((await pruneUserHistory(services, 'not valid!')).status, 'invalid-username');
  assert.equal((await pruneUserHistory(services, 'nobody')).status, 'not-found');

  reddit.setWikiPage(
    'testsub',
    'user_post_history/alice',
    formatWikiEntries([
      { id: 'old1', createdSec: NOW - 9 * SECONDS_PER_DAY, title: 'Old 1' },
      { id: 'live1', createdSec: NOW - 1 * SECONDS_PER_DAY, title: 'Live 1' },
    ]),
  );
  const p1 = await pruneUserHistory(services, 'u/Alice');
  assert.deepEqual(p1, {
    status: 'pruned',
    author: 'alice',
    page: 'user_post_history/alice',
    activeCount: 1,
    pruned: 1,
  });

  // Running again with nothing expired is a no-op.
  const p2 = await pruneUserHistory(services, 'alice');
  assert.deepEqual(p2, {
    status: 'unchanged',
    author: 'alice',
    page: 'user_post_history/alice',
    activeCount: 1,
  });

  // When every entry expires, the existing page is cleared to empty string.
  reddit.setWikiPage(
    'testsub',
    'user_post_history/bob',
    formatWikiEntries([{ id: 'old2', createdSec: NOW - 10 * SECONDS_PER_DAY, title: 'Old 2' }]),
  );
  const p3 = await pruneUserHistory(services, 'bob');
  assert.deepEqual(p3, {
    status: 'pruned',
    author: 'bob',
    page: 'user_post_history/bob',
    activeCount: 0,
    pruned: 1,
  });
  assert.equal(reddit.readWiki('testsub', 'user_post_history/bob', 'v1'), '');
});
