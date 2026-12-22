/**
 * Platform-independent service interfaces. Business logic in `core/` depends
 * only on these ports so it can be unit-tested directly under Node without the
 * Devvit runtime.
 */

import type { SubredditConfig } from './config';

export type WikiVersion = 'v1' | 'v2';

export interface PostInfo {
  id: string;
  title: string;
  authorName: string;
  createdAtSec: number;
  removed: boolean;
  spam: boolean;
  deleted: boolean;
  subredditName: string;
}

export interface WriteWikiPageOptions {
  reason?: string;
  wikiVersion?: WikiVersion;
}

export interface RedditPort {
  getCurrentUsername(): Promise<string | undefined>;
  getModerators(subredditName: string): Promise<string[]>;
  getPost(id: string): Promise<PostInfo | undefined>;
  getNewPosts(subredditName: string, limit: number): Promise<PostInfo[]>;
  getWikiPage(subredditName: string, page: string, wikiVersion?: WikiVersion): Promise<string | undefined>;
  writeWikiPage(
    subredditName: string,
    page: string,
    content: string,
    options?: WriteWikiPageOptions,
  ): Promise<void>;
  isWikiV2Enabled(subredditName: string): Promise<boolean>;
}

export interface Logger {
  info(message: string): void;
  warn(message: string): void;
  error(message: string): void;
}

export const consoleLogger: Logger = {
  info: (message) => console.log(`[postlogger] ${message}`),
  warn: (message) => console.warn(`[postlogger] ${message}`),
  error: (message) => console.error(`[postlogger] ${message}`),
};

export interface Services {
  reddit: RedditPort;
  config: SubredditConfig;
  /** Subreddit name normalized to lowercase. */
  currentSub: string;
  /** Subreddit display name for user-facing messages. */
  currentSubDisplay: string;
  /** Current time in UTC epoch seconds. */
  nowSec: () => number;
  log: Logger;
}
