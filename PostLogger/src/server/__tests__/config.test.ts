import assert from 'node:assert/strict';
import test from 'node:test';

import {
  DEFAULT_RETENTION_DAYS,
  DEFAULT_WIKI_PREFIX,
  SECONDS_PER_DAY,
  parseIgnoredUsers,
  parseSubredditConfig,
  validateRetentionDays,
  validateWikiPrefix,
} from '../core/config';

test('parseSubredditConfig returns logger.py-compatible defaults when empty', () => {
  const cfg = parseSubredditConfig({});
  assert.equal(cfg.retentionDays, DEFAULT_RETENTION_DAYS);
  assert.equal(cfg.retentionSeconds, 7 * SECONDS_PER_DAY);
  assert.equal(cfg.wikiPagePrefix, DEFAULT_WIKI_PREFIX);
  assert.equal(cfg.skipRemovedPosts, true);
  assert.equal(cfg.ignoredUsers.size, 0);
  assert.equal(cfg.syncNewWiki, true);
});

test('parseSubredditConfig applies valid custom settings and falls back on invalid values', () => {
  const custom = parseSubredditConfig({
    retentionDays: 14,
    wikiPagePrefix: '/Custom_History/',
    skipRemovedPosts: false,
    ignoredUsers: 'u/AutoModerator, /u/SomeBot\nAnother_User',
    syncNewWiki: false,
  });
  assert.equal(custom.retentionDays, 14);
  assert.equal(custom.retentionSeconds, 14 * SECONDS_PER_DAY);
  assert.equal(custom.wikiPagePrefix, 'custom_history');
  assert.equal(custom.skipRemovedPosts, false);
  assert.deepEqual([...custom.ignoredUsers].sort(), ['another_user', 'automoderator', 'somebot']);
  assert.equal(custom.syncNewWiki, false);

  const invalid = parseSubredditConfig({
    retentionDays: -5,
    wikiPagePrefix: 'config/automoderator',
  });
  assert.equal(invalid.retentionDays, DEFAULT_RETENTION_DAYS);
  assert.equal(invalid.wikiPagePrefix, DEFAULT_WIKI_PREFIX);
});

test('validateRetentionDays enforces positive bounds', () => {
  assert.equal(validateRetentionDays(7), undefined);
  assert.equal(validateRetentionDays('1'), undefined);
  assert.equal(validateRetentionDays(3650), undefined);
  assert.ok(validateRetentionDays(0));
  assert.ok(validateRetentionDays(-1));
  assert.ok(validateRetentionDays(9999));
  assert.ok(validateRetentionDays('abc'));
  assert.ok(validateRetentionDays(''));
});

test('validateWikiPrefix rejects empty, traversal, and config/ paths', () => {
  assert.equal(validateWikiPrefix('user_post_history'), undefined);
  assert.equal(validateWikiPrefix('logs/post-history'), undefined);
  assert.ok(validateWikiPrefix(''));
  assert.ok(validateWikiPrefix('   '));
  assert.ok(validateWikiPrefix('config'));
  assert.ok(validateWikiPrefix('config/automoderator'));
  assert.ok(validateWikiPrefix('a/../b'));
  assert.ok(validateWikiPrefix('a//b'));
  assert.ok(validateWikiPrefix('bad space'));
});

test('parseIgnoredUsers ignores invalid tokens', () => {
  const set = parseIgnoredUsers('u/Alice, bad!user, , /u/Bob');
  assert.deepEqual([...set].sort(), ['alice', 'bob']);
});
