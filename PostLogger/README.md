# PostLogger

PostLogger tracks each user's recent posts on a subreddit and publishes them to a public per-user wiki page (`wiki/user_post_history/<username>`). Entries older than the configured retention window (default 7 days) are pruned automatically whenever that user's page is updated.

This is the Devvit Web version of `logger.py`, run by u/RegExr. All history is stored directly on the subreddit's wiki pages — no Redis database, no external servers, and no data shared between subreddit installations.

## What the app does

* **Automatic post logging (`onPostCreate`)**: When a user submits a post, PostLogger appends `[<title>](https://redd.it/<id>) - <UTC timestamp>` to `wiki/user_post_history/<username>` and prunes entries older than the retention window.
* **Modqueue approvals (`onModAction`)**: If AutoModerator or the spam filter removed a post before logging and a moderator later approves it, PostLogger records it automatically (if still within the retention window).
* **Public wiki storage**: Uses the exact same markdown format as the legacy `logger.py`, so existing `user_post_history/<username>` pages continue seamlessly with no migration.
* **Classic & New Reddit wiki support**: Always writes to the classic wiki (`old.reddit.com`) and, when enabled on subreddits that use Reddit's new wiki (`v2`), mirrors the same content so pages are also viewable on `www.reddit.com` and mobile apps.

## Settings

Configured on each subreddit's Installed Apps settings page (`https://developers.reddit.com/r/<subreddit>/apps/postloggerbot`):

Setting | Default | What it does
------- | ------- | ------------
Post history retention (days) | `7` | Posts older than this many days are pruned when a user's wiki page is updated
Wiki page prefix | `user_post_history` | Writes history to `wiki/<prefix>/<username>`
Skip removed or spam-filtered posts | On | Ignores posts already removed or marked as spam when logged (turn off to log every submitted post)
Ignored usernames | *(empty)* | Comma-separated usernames whose posts are skipped (for example `AutoModerator`)
Also update new Reddit wiki (v2) | On | Mirrors updates to Reddit's new wiki (`v2`) when the subreddit supports it

## Mod menu tools

* **PostLogger: log this post** (on any post) — immediately records that post on the author's history wiki page if it is within the retention window.
* **PostLogger: sync recent posts** (on the subreddit) — scans the 20 newest posts and updates each author's wiki page, matching the legacy script's sweep.
* **PostLogger: prune user history** (on the subreddit) — removes expired entries from a specific user's wiki page on demand.

## Privacy and terms

See [PRIVACY.md](PRIVACY.md) and [TERMS.md](TERMS.md). Developer and deployment instructions are in [DEVELOPING.md](DEVELOPING.md).
