/**
 * Builds the per-request Services bundle from the Devvit runtime context.
 */

import { context, reddit, settings } from '@devvit/web/server';

import { parseSubredditConfig } from '../core/config';
import type { SettingsValues } from '../core/config';
import { consoleLogger } from '../core/services';
import type { Services } from '../core/services';
import { errorMessage } from '../core/util';
import { DevvitRedditPort } from './redditAdapter';

async function resolveSubredditName(hint?: string): Promise<string> {
  const fromContext = context.subredditName || hint || '';
  if (fromContext) {
    return fromContext;
  }
  const subreddit = await reddit.getCurrentSubreddit();
  return subreddit.name;
}

async function readSettings(): Promise<SettingsValues> {
  try {
    return (await settings.getAll()) ?? {};
  } catch (error) {
    consoleLogger.warn(`Unable to read subreddit settings, using defaults: ${errorMessage(error)}`);
    return {};
  }
}

export async function buildServices(subredditHint?: string): Promise<Services> {
  const [rawSettings, subredditDisplay] = await Promise.all([
    readSettings(),
    resolveSubredditName(subredditHint),
  ]);
  return {
    reddit: new DevvitRedditPort(),
    config: parseSubredditConfig(rawSettings),
    currentSub: subredditDisplay.toLowerCase(),
    currentSubDisplay: subredditDisplay,
    nowSec: () => Math.floor(Date.now() / 1000),
    log: consoleLogger,
  };
}
