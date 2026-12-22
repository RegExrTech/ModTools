/**
 * RedditPort implementation backed by `@devvit/web/server`'s `reddit` client.
 *
 * This is the only module that calls `reddit.*`, converting Devvit model
 * objects into plain data so the business logic stays testable under Node.
 */

import { reddit } from '@devvit/web/server';

import { postFullname } from '../core/format';
import type { PostInfo, RedditPort, WikiVersion, WriteWikiPageOptions } from '../core/services';
import { errorMessage } from '../core/util';

type DevvitPost = Awaited<ReturnType<typeof reddit.getPostById>>;
type PostId = Parameters<typeof reddit.getPostById>[0];

const DEFAULT_EDIT_REASON = 'PostLogger update';
const WIKI_V2_CACHE_TTL_MS = 10 * 60 * 1000;

const wikiV2Cache = new Map<string, { enabled: boolean; checkedAtMs: number }>();

function isNotFound(error: unknown): boolean {
  return /not.?found|404|PAGE_NOT_FOUND|does ?n[o']t exist/i.test(errorMessage(error));
}

function toPostInfo(post: DevvitPost): PostInfo {
  const authorName = post.authorName || '[deleted]';
  const removedBy = (post.removedByCategory ?? '').toLowerCase();
  const deleted = authorName === '[deleted]' || removedBy === 'deleted' || removedBy === 'author';
  return {
    id: post.id,
    title: post.title ?? '',
    authorName,
    createdAtSec: Math.floor(post.createdAt.getTime() / 1000),
    removed: post.removed || (removedBy !== '' && !deleted),
    spam: post.spam,
    deleted,
    subredditName: post.subredditName ?? '',
  };
}

export class DevvitRedditPort implements RedditPort {
  async getCurrentUsername(): Promise<string | undefined> {
    try {
      return (await reddit.getCurrentUsername())?.toLowerCase();
    } catch {
      return undefined;
    }
  }

  async getModerators(subredditName: string): Promise<string[]> {
    const mods = await reddit.getModerators({ subredditName, limit: 1000, pageSize: 100 }).all();
    return mods.map((user) => user.username.toLowerCase());
  }

  async getPost(id: string): Promise<PostInfo | undefined> {
    const fullname = postFullname(id);
    if (!fullname) {
      return undefined;
    }
    try {
      return toPostInfo(await reddit.getPostById(fullname as PostId));
    } catch (error) {
      if (isNotFound(error)) {
        return undefined;
      }
      throw error;
    }
  }

  async getNewPosts(subredditName: string, limit: number): Promise<PostInfo[]> {
    const posts = await reddit.getNewPosts({ subredditName, limit, pageSize: Math.min(limit, 100) }).all();
    return posts.map(toPostInfo);
  }

  async getWikiPage(
    subredditName: string,
    page: string,
    wikiVersion: WikiVersion = 'v1',
  ): Promise<string | undefined> {
    try {
      const wikiPage = await reddit.getWikiPage(subredditName, page, { wikiVersion });
      return wikiPage.content ?? '';
    } catch (error) {
      if (isNotFound(error)) {
        return undefined;
      }
      throw error;
    }
  }

  async writeWikiPage(
    subredditName: string,
    page: string,
    content: string,
    options: WriteWikiPageOptions = {},
  ): Promise<void> {
    // Devvit's updateWikiPage upserts (creates the page if it does not exist yet).
    await reddit.updateWikiPage({
      subredditName,
      page,
      content,
      reason: options.reason ?? DEFAULT_EDIT_REASON,
      wikiVersion: options.wikiVersion ?? 'v1',
    });
  }

  async isWikiV2Enabled(subredditName: string): Promise<boolean> {
    const key = subredditName.toLowerCase();
    const now = Date.now();
    const cached = wikiV2Cache.get(key);
    if (cached && now - cached.checkedAtMs < WIKI_V2_CACHE_TTL_MS) {
      return cached.enabled;
    }
    const enabled = await reddit.isWikiV2Enabled(subredditName);
    wikiV2Cache.set(key, { enabled, checkedAtMs: now });
    return enabled;
  }
}
