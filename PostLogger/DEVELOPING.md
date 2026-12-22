# PostLogger developer guide

PostLogger is `logger.py` rebuilt as a [Devvit Web](https://developers.reddit.com/docs) app. All post history is stored directly on each subreddit's public wiki pages (`wiki/user_post_history/<username>`), with no Redis and no external HTTP permissions.

## Layout

File | What it does | Legacy (`logger.py`)
---- | ------------ | --------------------
[`devvit.json`](devvit.json) | Permissions (`reddit` only), triggers, mod menu items, form, and subreddit settings | Top-level constants, cron
[`src/server/main.ts`](src/server/main.ts) | Express routes for every endpoint declared in `devvit.json` | `main()`
[`src/server/core/format.ts`](src/server/core/format.ts) | Title sanitization, UTC `ctime` formatting/parsing, wiki markdown serialization & parsing | `string.printable` filter, `time.ctime`, wiki line formatting
[`src/server/core/logger.ts`](src/server/core/logger.ts) | History merging, deduplication, 7-day pruning, single-post logging, 20-post sync, manual prune | `main()`, `get_db`/`dump` replaced by wiki read/write
[`src/server/core/config.ts`](src/server/core/config.ts) | Subreddit settings defaults, parsing, and save-time validation | Hardcoded `7 * 24 * 60 * 60` and `user_post_history/`
[`src/server/core/services.ts`](src/server/core/services.ts) | Platform-independent `RedditPort` and `Services` interfaces | PRAW
[`src/server/devvit/`](src/server/devvit/) | Thin adapters to `@devvit/web/server` (`reddit`, `settings`, `context`) | PRAW
[`src/server/__tests__/`](src/server/__tests__/) | In-memory fakes and unit tests (`node --test`) | —

Business logic in `src/server/core/` never imports `@devvit/web`, so the full test suite runs directly with Node.

## Differences from `logger.py`

* **Wiki-only storage (no JSON file, no Redis):** Each user's `user_post_history/<author>` page is parsed, pruned, deduplicated by bare post ID, sorted oldest-first, and written back directly. Existing wiki pages written by `logger.py` are compatible out of the box.
* **Event-driven instead of polling:** Uses `onPostCreate` (and `onModAction` for `approvelink`) rather than polling `subreddit.new(limit=20)` on a cron loop. Moderators can still trigger an on-demand 20-post sweep via **PostLogger: sync recent posts**.
* **Multi-post ordering fix:** Deduplicating by post ID and sorting by creation timestamp prevents dropping an older post when a user makes multiple posts within the same sweep.
* **UTC timestamps:** Uses Python `time.ctime` format in UTC (`Dow Mon DD HH:MM:SS YYYY`).
* **Classic & new Reddit wiki:** Classic wiki (`v1`, `old.reddit.com`) is the canonical store; when `syncNewWiki` is enabled and `reddit.isWikiV2Enabled()` is true, updates are mirrored to `v2` (`www.reddit.com` and mobile apps).

## Local setup, testing, and deployment

Devvit requires Node 22. Copy the project out of CitC to your local machine (`~/Desktop/Projects/ModTools/PostLogger`):

```bash
mkdir -p ~/Desktop/Projects/ModTools/PostLogger
ssh devonwassonct.c.googlers.com \
  'tar -C /google/src/cloud/devonwasson/convert_postlogger_to_devvit/google3/experimental/users/devonwasson/PostLogger -cf - .' \
  | tar -xmf - -C ~/Desktop/Projects/ModTools/PostLogger
cd ~/Desktop/Projects/ModTools/PostLogger
npm install
npm run check
npm test
npm run build
```

Playtest on a test subreddit:

```bash
npm run login
# (Optional: temporarily change "name" in devvit.json to a dev slug such as "postloggerbot-dev")
npx devvit playtest r/<your_test_subreddit>
```

Upload and publish when ready:

```bash
npm run deploy
# or to publish publicly:
npm run launch
```

## Cutting over from `logger.py`

1. Stop the cron job running `logger.py` for the subreddit.
2. Install PostLogger on the subreddit and adjust settings on `https://developers.reddit.com/r/<subreddit>/apps/postloggerbot` if non-default retention or wiki prefix is needed.
3. Optionally run **Mod Tools > PostLogger: sync recent posts** once to capture any posts submitted during the switchover. Existing `user_post_history/<author>` pages are read and updated automatically.
