import assert from 'node:assert/strict';
import test from 'node:test';

import {
  barePostId,
  formatCtimeUtc,
  formatWikiEntries,
  formatWikiEntry,
  normalizeUsername,
  parseCtimeUtc,
  parseWikiEntries,
  postFullname,
  sanitizeTitle,
  wikiPagePath,
} from '../core/format';
import { normalizeEpochSeconds } from '../core/util';

test('barePostId and postFullname normalize t3_ prefixes', () => {
  assert.equal(barePostId('t3_1AbC2d'), '1abc2d');
  assert.equal(barePostId('  1abc2d  '), '1abc2d');
  assert.equal(postFullname('1abc2d'), 't3_1abc2d');
  assert.equal(postFullname('T3_1ABC2D'), 't3_1abc2d');
  assert.equal(postFullname('invalid!id'), '');
});

test('normalizeUsername cleans prefixes and rejects deleted/invalid names', () => {
  assert.equal(normalizeUsername('u/RegExr'), 'regexr');
  assert.equal(normalizeUsername('/u/Test_User-1'), 'test_user-1');
  assert.equal(normalizeUsername('[deleted]'), undefined);
  assert.equal(normalizeUsername(''), undefined);
  assert.equal(normalizeUsername('bad name'), undefined);
});

test('wikiPagePath joins normalized prefix and lowercase username', () => {
  assert.equal(wikiPagePath('user_post_history', 'RegExr'), 'user_post_history/regexr');
  assert.equal(wikiPagePath('/custom/posts/', 'Alice'), 'custom/posts/alice');
});

test('sanitizeTitle matches logger.py ASCII printable and quote stripping', () => {
  assert.equal(sanitizeTitle('[USA-CA] [H] "GPU" \'4090\' 🔥 [W] PayPal'), '[USA-CA] [H] GPU 4090  [W] PayPal');
  assert.equal(sanitizeTitle('Line 1\nLine\t2'), 'Line 1 Line 2');
  assert.equal(sanitizeTitle('🔥🎉✨'), '(untitled)');
  assert.equal(sanitizeTitle('"""\'\'\''), '(untitled)');
});

test('formatCtimeUtc matches Python time.ctime output in UTC including single-digit days', () => {
  assert.equal(formatCtimeUtc(1764576309), 'Mon Dec  1 08:05:09 2025');
  assert.equal(formatCtimeUtc(1797951607), 'Tue Dec 22 15:00:07 2026');
  assert.equal(formatCtimeUtc(0), 'Thu Jan  1 00:00:00 1970');
});

test('parseCtimeUtc round-trips ctime, tolerates single-space days, and rejects invalid dates', () => {
  assert.equal(parseCtimeUtc('Mon Dec  1 08:05:09 2025'), 1764576309);
  assert.equal(parseCtimeUtc('Mon Dec 1 08:05:09 2025'), 1764576309);
  assert.equal(parseCtimeUtc('Tue Dec 22 15:00:07 2026'), 1797951607);
  assert.equal(parseCtimeUtc('Tue Dec 22 15:00:07 2026 UTC'), 1797951607);
  assert.equal(parseCtimeUtc('2026-12-22T15:00:07Z'), 1797951607);
  assert.equal(parseCtimeUtc('Fri Feb 30 12:00:00 2026'), undefined);
  assert.equal(parseCtimeUtc('not a date'), undefined);
});

test('formatWikiEntries and parseWikiEntries round-trip bracketed titles and legacy pages', () => {
  const entries = [
    {
      id: '1abc2d',
      createdSec: 1764576309,
      title: '[USA-CA] [H] Keyboard (TKL) [W] PayPal',
    },
    {
      id: '2efg3h',
      createdSec: 1797951607,
      title: 'Simple title - with dashes',
    },
  ];
  const markdown = formatWikiEntries(entries);
  assert.equal(
    markdown,
    '[[USA-CA] [H] Keyboard (TKL) [W] PayPal](https://redd.it/1abc2d) - Mon Dec  1 08:05:09 2025\n\n' +
      '[Simple title - with dashes](https://redd.it/2efg3h) - Tue Dec 22 15:00:07 2026',
  );
  assert.deepEqual(parseWikiEntries(markdown), entries);
});

test('parseWikiEntries handles empty titles, http links, single-space days, and ignores bad lines', () => {
  const legacy = [
    '[](https://redd.it/empty1) - Mon Dec 1 08:05:09 2025',
    'Some stray heading or note',
    '[Valid Post](http://redd.it/ok2) - Tue Dec 22 15:00:07 2026',
    '[Bad Date](https://redd.it/bad3) - totally invalid',
  ].join('\n\n');

  assert.deepEqual(parseWikiEntries(legacy), [
    { id: 'empty1', createdSec: 1764576309, title: '' },
    { id: 'ok2', createdSec: 1797951607, title: 'Valid Post' },
  ]);
});

test('formatWikiEntry renders exact logger.py format', () => {
  assert.equal(
    formatWikiEntry({ id: 'xyz99', createdSec: 1797951607, title: 'Hello World' }),
    '[Hello World](https://redd.it/xyz99) - Tue Dec 22 15:00:07 2026',
  );
});

test('normalizeEpochSeconds handles milliseconds, seconds, Date, and ISO strings', () => {
  assert.equal(normalizeEpochSeconds(1797951607000, 0), 1797951607);
  assert.equal(normalizeEpochSeconds(1797951607, 0), 1797951607);
  assert.equal(normalizeEpochSeconds('1797951607000', 0), 1797951607);
  assert.equal(normalizeEpochSeconds('2026-12-22T15:00:07.000Z', 0), 1797951607);
  assert.equal(normalizeEpochSeconds(new Date(1797951607000), 0), 1797951607);
  assert.equal(normalizeEpochSeconds(undefined, 12345), 12345);
});
