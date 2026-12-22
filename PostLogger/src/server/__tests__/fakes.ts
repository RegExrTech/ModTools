/**
 * In-memory fakes for unit testing PostLogger without the Devvit runtime.
 */

import { parseSubredditConfig } from '../core/config';
import type { SettingsValues } from '../core/config';
import { barePostId } from '../core/format';
import type { Logger, PostInfo, RedditPort, Services, WikiVersion, WriteWikiPageOptions } from '../core/services';

export interface WikiWriteRecord {
  subredditName: string;
  page: string;
  content: string;
  reason?: string;
  wikiVersion: WikiVersion;
}

export class FakeRedditPort implements RedditPort {
  currentUsername: string | undefined = 'moduser';
  moderators = new Map<string, string[]>();
  posts = new Map<string, PostInfo>();
  newPosts = new Map<string, PostInfo[]>();
  wikiV1 = new Map<string, string>();
  wikiV2 = new Map<string, string>();
  wikiV2Enabled = new Set<string>();
  wikiWrites: WikiWriteRecord[] = [];
  failV2Writes = false;
  failUsers = new Set<string>();

  private wikiKey(subredditName: string, page: string): string {
    return `${subredditName.toLowerCase()}::${page.toLowerCase()}`;
  }

  private wikiStore(version: WikiVersion): Map<string, string> {
    return version === 'v2' ? this.wikiV2 : this.wikiV1;
  }

  setWikiPage(subredditName: string, page: string, content: string, version: WikiVersion = 'v1'): void {
    this.wikiStore(version).set(this.wikiKey(subredditName, page), content);
  }

  readWiki(subredditName: string, page: string, version: WikiVersion = 'v1'): string | undefined {
    return this.wikiStore(version).get(this.wikiKey(subredditName, page));
  }

  async getCurrentUsername(): Promise<string | undefined> {
    return this.currentUsername;
  }

  async getModerators(subredditName: string): Promise<string[]> {
    return this.moderators.get(subredditName.toLowerCase()) ?? [];
  }

  async getPost(id: string): Promise<PostInfo | undefined> {
    return this.posts.get(barePostId(id));
  }

  async getNewPosts(subredditName: string, limit: number): Promise<PostInfo[]> {
    return (this.newPosts.get(subredditName.toLowerCase()) ?? []).slice(0, limit);
  }

  async getWikiPage(
    subredditName: string,
    page: string,
    wikiVersion: WikiVersion = 'v1',
  ): Promise<string | undefined> {
    return this.wikiStore(wikiVersion).get(this.wikiKey(subredditName, page));
  }

  async writeWikiPage(
    subredditName: string,
    page: string,
    content: string,
    options: WriteWikiPageOptions = {},
  ): Promise<void> {
    const version = options.wikiVersion ?? 'v1';
    const userSegment = page.split('/').pop()?.toLowerCase() ?? '';
    if (this.failUsers.has(userSegment)) {
      throw new Error(`Simulated wiki write error for ${userSegment}`);
    }
    if (version === 'v2' && this.failV2Writes) {
      throw new Error('Simulated v2 wiki failure');
    }
    this.wikiStore(version).set(this.wikiKey(subredditName, page), content);
    this.wikiWrites.push({
      subredditName: subredditName.toLowerCase(),
      page,
      content,
      reason: options.reason,
      wikiVersion: version,
    });
  }

  async isWikiV2Enabled(subredditName: string): Promise<boolean> {
    return this.wikiV2Enabled.has(subredditName.toLowerCase());
  }
}

export interface TestHarness {
  reddit: FakeRedditPort;
  services: Services;
  logs: { level: 'info' | 'warn' | 'error'; message: string }[];
  setNowSec: (sec: number) => void;
}

export function createTestHarness(options: {
  subreddit?: string;
  settings?: SettingsValues;
  nowSec?: number;
} = {}): TestHarness {
  const reddit = new FakeRedditPort();
  const subredditDisplay = options.subreddit ?? 'TestSub';
  let currentNowSec = options.nowSec ?? 1_797_951_607; // Tue Dec 22 15:00:07 2026 UTC
  const logs: { level: 'info' | 'warn' | 'error'; message: string }[] = [];
  const log: Logger = {
    info: (message) => logs.push({ level: 'info', message }),
    warn: (message) => logs.push({ level: 'warn', message }),
    error: (message) => logs.push({ level: 'error', message }),
  };
  const services: Services = {
    reddit,
    config: parseSubredditConfig(options.settings ?? {}),
    currentSub: subredditDisplay.toLowerCase(),
    currentSubDisplay: subredditDisplay,
    nowSec: () => currentNowSec,
    log,
  };
  return {
    reddit,
    services,
    logs,
    setNowSec: (sec: number) => {
      currentNowSec = sec;
    },
  };
}
