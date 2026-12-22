/**
 * PostLogger on Devvit: server entry point.
 *
 * Every endpoint declared in `devvit.json` is registered here:
 *
 *   triggers   POST /internal/triggers/on-post-create           log new posts to wiki/<prefix>/<author>
 *              POST /internal/triggers/on-mod-action            log posts approved from modqueue (`approvelink`)
 *   settings   POST /internal/settings/validate/retention-days  validate retention window in days
 *              POST /internal/settings/validate/wiki-prefix     validate wiki page prefix
 *   menu/form  POST /internal/menu/log-post                     moderator action on a post to log it now
 *              POST /internal/menu/sync-recent                  moderator action to sync the 20 newest posts
 *              POST /internal/menu/prune-user                   moderator form to prune a user's expired entries
 *              POST /internal/form/prune-user                   form submit handler for pruning a user's wiki page
 *
 * Business logic lives in `./core` and never imports `@devvit/web` directly.
 */

import express from 'express';
import type { Request, Response } from 'express';
import { createServer, getServerPort } from '@devvit/web/server';
import type { SettingsValidationResponse, UiResponse } from '@devvit/web/shared';

import { validateRetentionDays, validateWikiPrefix } from './core/config';
import { barePostId, postFullname } from './core/format';
import { logPost, pruneUserHistory, syncRecentPosts } from './core/logger';
import { consoleLogger } from './core/services';
import type { PostInfo, Services } from './core/services';
import { errorMessage, normalizeEpochSeconds, truncate } from './core/util';
import { buildServices } from './devvit/services';

const app = express();
app.use(express.json({ limit: '2mb' }));

type Json = Record<string, unknown>;

function asObject(value: unknown): Json {
  return value && typeof value === 'object' ? (value as Json) : {};
}

function asText(value: unknown): string {
  return typeof value === 'string' ? value : value === undefined || value === null ? '' : String(value);
}

function asBoolean(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

function formValues(body: unknown): Json {
  const root = asObject(body);
  return root.values && typeof root.values === 'object' ? asObject(root.values) : root;
}

/** Registers a POST handler that always responds with JSON and logs unexpected errors. */
function post(path: string, handler: (req: Request) => Promise<Json | void>, fallback: Json): void {
  app.post(path, async (req: Request, res: Response) => {
    try {
      res.json((await handler(req)) ?? fallback);
    } catch (error) {
      consoleLogger.error(`${path} failed: ${errorMessage(error)}`);
      res.json(fallback);
    }
  });
}

function toast(text: string): UiResponse {
  return { showToast: truncate(text, 300) };
}

/** Registers a moderator menu or form endpoint with friendly error toasts. */
function ui(path: string, handler: (req: Request) => Promise<UiResponse>): void {
  app.post(path, async (req: Request, res: Response) => {
    consoleLogger.info(`${path} requested`);
    try {
      res.json(await handler(req));
    } catch (error) {
      const reason = errorMessage(error);
      consoleLogger.error(`${path} failed: ${reason}`);
      res.json(toast(`Something went wrong: ${reason}`));
    }
  });
}

const OK: Json = { status: 'ok' };
const SETTING_OK: Json = { success: true };

// --------------------------------------------------------------------- triggers

interface ParsedPostCreateEvent {
  id: string;
  title: string;
  authorName: string;
  createdAtSec: number;
  deleted: boolean;
  spam: boolean;
  subredditName: string;
}

function parsePostCreate(body: unknown, fallbackSec: number): ParsedPostCreateEvent | undefined {
  const root = asObject(body);
  const event = asObject(root.event ?? root);
  const postObj = asObject(event.post);
  const id = postFullname(asText(postObj.id));
  if (!id) {
    return undefined;
  }
  return {
    id,
    title: asText(postObj.title),
    authorName: asText(asObject(event.author).name),
    createdAtSec: normalizeEpochSeconds(postObj.createdAt, fallbackSec),
    deleted: asBoolean(postObj.deleted, false),
    spam: asBoolean(postObj.spam, false),
    subredditName: asText(asObject(event.subreddit).name),
  };
}

post(
  '/internal/triggers/on-post-create',
  async (req) => {
    const nowSec = Math.floor(Date.now() / 1000);
    const event = parsePostCreate(req.body, nowSec);
    if (!event) {
      return OK;
    }
    const s = await buildServices(event.subredditName || undefined);
    let postInfo: PostInfo;

    if (s.config.skipRemovedPosts || !event.authorName || !event.title) {
      const loaded = await s.reddit.getPost(event.id);
      if (!loaded) {
        if (s.config.skipRemovedPosts) {
          return { status: 'ok', outcome: 'missing' };
        }
        postInfo = {
          id: event.id,
          title: event.title,
          authorName: event.authorName || '[deleted]',
          createdAtSec: event.createdAtSec,
          removed: false,
          spam: event.spam,
          deleted: event.deleted,
          subredditName: event.subredditName || s.currentSub,
        };
      } else {
        // When logging removed/deleted posts is enabled, keep the trigger payload's
        // author/title if the user deleted the post before `getPost` ran.
        const preserveDeletedAuthor = !s.config.skipRemovedPosts && loaded.authorName === '[deleted]' && event.authorName;
        postInfo = {
          ...loaded,
          authorName: preserveDeletedAuthor ? event.authorName : loaded.authorName,
          title: loaded.title || event.title,
        };
      }
    } else {
      postInfo = {
        id: event.id,
        title: event.title,
        authorName: event.authorName,
        createdAtSec: event.createdAtSec,
        removed: false,
        spam: event.spam,
        deleted: event.deleted,
        subredditName: event.subredditName || s.currentSub,
      };
    }

    const result = await logPost(s, postInfo);
    return { status: 'ok', outcome: result.status };
  },
  OK,
);

/**
 * If AutoModerator or the spam filter removed a post before `onPostCreate` ran
 * and a moderator later approves it, log it automatically (idempotent).
 */
post(
  '/internal/triggers/on-mod-action',
  async (req) => {
    const root = asObject(req.body);
    const event = asObject(root.event ?? root);
    const action = asText(event.action).toLowerCase();
    if (action !== 'approvelink') {
      return OK;
    }
    const targetPost = asObject(event.targetPost);
    const id = postFullname(asText(targetPost.id));
    if (!id) {
      return OK;
    }
    const subredditName = asText(asObject(event.subreddit).name);
    const s = await buildServices(subredditName || undefined);
    const loaded = await s.reddit.getPost(id);
    if (!loaded) {
      return { status: 'ok', outcome: 'missing' };
    }
    const result = await logPost(s, loaded);
    return { status: 'ok', outcome: result.status };
  },
  OK,
);

// --------------------------------------------------------- settings validation

function settingValidationResponse(error: string | undefined): SettingsValidationResponse {
  return error ? { success: false, error } : { success: true };
}

post(
  '/internal/settings/validate/retention-days',
  async (req) => settingValidationResponse(validateRetentionDays(asObject(req.body).value)),
  SETTING_OK,
);

post(
  '/internal/settings/validate/wiki-prefix',
  async (req) => settingValidationResponse(validateWikiPrefix(asObject(req.body).value)),
  SETTING_OK,
);

// ------------------------------------------------------------ moderator checks

type ModCheck = { username: string } | { denied: UiResponse };

/** Defense in depth: menu items are moderator-only in `devvit.json`, but verify here too. */
async function checkModerator(s: Services): Promise<ModCheck> {
  const username = await s.reddit.getCurrentUsername();
  if (username) {
    const mods = await s.reddit.getModerators(s.currentSub);
    if (mods.includes(username)) {
      return { username };
    }
  }
  return { denied: toast(`Only moderators of r/${s.currentSubDisplay} can do that.`) };
}

// ------------------------------------------------------ menu: log this post

ui('/internal/menu/log-post', async (req) => {
  const s = await buildServices();
  const check = await checkModerator(s);
  if ('denied' in check) {
    return check.denied;
  }
  const targetId = asText(asObject(req.body).targetId);
  const loaded = await s.reddit.getPost(targetId);
  if (!loaded) {
    return toast('Could not load that post.');
  }
  const id = barePostId(loaded.id);
  const result = await logPost(s, loaded, { ignoreRemovedSetting: true, ignoreUserFilter: true });
  switch (result.status) {
    case 'updated':
      return toast(
        `Logged post ${id} to wiki/${result.page} (${result.activeCount} active post${result.activeCount === 1 ? '' : 's'}).`,
      );
    case 'unchanged':
      return toast(`Post ${id} is already recorded on wiki/${result.page}.`);
    case 'expired':
      return toast(
        `Skipped: post ${id} is older than the ${s.config.retentionDays}-day retention window.`,
      );
    case 'deleted-author':
      return toast('Skipped: this post has a deleted author.');
    case 'other-subreddit':
      return toast(`That post does not belong to r/${s.currentSubDisplay}.`);
    case 'removed':
    case 'ignored-user':
      return toast(`Skipped post ${id}.`);
  }
});

// -------------------------------------------------- menu: sync recent posts

ui('/internal/menu/sync-recent', async () => {
  const s = await buildServices();
  const check = await checkModerator(s);
  if ('denied' in check) {
    return check.denied;
  }
  const summary = await syncRecentPosts(s);
  const parts = [
    `Scanned ${summary.scannedPosts} recent post${summary.scannedPosts === 1 ? '' : 's'}: updated ${summary.updatedUsers} user wiki page${summary.updatedUsers === 1 ? '' : 's'}`,
  ];
  if (summary.unchangedUsers > 0) {
    parts.push(`${summary.unchangedUsers} already up to date`);
  }
  if (summary.failedUsers > 0) {
    parts.push(`${summary.failedUsers} failed (see app logs)`);
  }
  return toast(`${parts.join(', ')}.`);
});

// -------------------------------------------------- menu: prune user history

ui('/internal/menu/prune-user', async () => {
  const s = await buildServices();
  const check = await checkModerator(s);
  if ('denied' in check) {
    return check.denied;
  }
  return {
    showForm: {
      name: 'pruneUserForm',
      form: {
        title: 'PostLogger: prune user history',
        description: `Removes entries older than ${s.config.retentionDays} day${s.config.retentionDays === 1 ? '' : 's'} from a user's wiki/${s.config.wikiPagePrefix}/<username> page.`,
        acceptLabel: 'Prune',
        fields: [
          {
            type: 'string',
            name: 'username',
            label: 'Reddit username',
            helpText: 'With or without u/.',
            required: true,
          },
        ],
      },
    },
  };
});

ui('/internal/form/prune-user', async (req) => {
  const s = await buildServices();
  const check = await checkModerator(s);
  if ('denied' in check) {
    return check.denied;
  }
  const result = await pruneUserHistory(s, asText(formValues(req.body).username));
  switch (result.status) {
    case 'invalid-username':
      return toast('Please enter a valid Reddit username.');
    case 'not-found':
      return toast(`No wiki page found at wiki/${result.page}.`);
    case 'unchanged':
      return toast(
        `No expired entries on wiki/${result.page} (${result.activeCount} active post${result.activeCount === 1 ? '' : 's'}).`,
      );
    case 'pruned':
      return toast(
        `Pruned ${result.pruned} expired post${result.pruned === 1 ? '' : 's'} from wiki/${result.page} (${result.activeCount} remaining).`,
      );
  }
});

// ----------------------------------------------------------------------- server

app.use((req: Request, res: Response) => {
  consoleLogger.error(`No route for ${req.method} ${req.path}. Is the installed build older than its devvit.json?`);
  res.status(404).json({ status: 'not found' });
});

const server = createServer(app);
server.on('error', (error: Error) => consoleLogger.error(`server error: ${error.stack ?? error.message}`));
server.listen(getServerPort());
