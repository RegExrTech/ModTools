# PostLogger privacy policy

*Last updated: December 22, 2026*

PostLogger is an app on Reddit's Developer Platform run by u/RegExr ("we"). It logs recent public posts by subreddit members to per-user wiki pages on the subreddit where it is installed.

## What PostLogger stores

PostLogger does not use Redis or any off-Reddit database. All data is stored exclusively on public wiki pages (`wiki/user_post_history/<username>`, or the subreddit's configured prefix) inside each installed subreddit:

* **Logged post entries:** post title (printable ASCII with quotes stripped), Reddit shortlink (`https://redd.it/<post_id>`), and UTC creation timestamp.
* **No cross-subreddit data:** each installation operates independently on its own subreddit.

PostLogger does not collect private messages, email addresses, IP addresses, passwords, or off-Reddit data.

## Who receives data

Only **Reddit**, because the app runs on and writes wiki pages exclusively within Reddit's Developer Platform. The app makes no external HTTP requests.

## Keeping and deleting data

Entries older than the subreddit's configured retention window (default 7 days) are pruned automatically when a user's wiki page is updated, or on demand by a subreddit moderator. Subreddit moderators can also edit or clear any wiki page directly. For questions, message u/RegExr on Reddit.
