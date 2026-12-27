import type { BrowserElementFacts } from './browser.types';
import { isAgentPage } from './browser-navigation-policy.util';
import { findBrowserSite } from './browser-sites.util';

/** Links that change something as soon as they are opened. */
const ACTING_LINK_PATTERN =
  /(?:^|[/?&=_-])(?:log-?out|sign-?out|delete|remove|unsubscribe|unfollow|deactivate|disconnect)(?:$|[/?&=_.-])/i;

const ACTION_WORD_PATTERN =
  /\b(?:accept|block|buy|comment|confirm|connect|delete|downvote|follow|following|invite|join|like|message|mute|pay|post|publish|react|reply|report|repost|retweet|save|send|share|submit|subscribe|unfollow|upvote|vote)\b/i;

/** Controls that only move around a page, by their whole label. */
const READING_LABELS = new Set([
  'back',
  'close',
  'load more',
  'more',
  'next',
  'previous',
  'read more',
  'see more',
  'show more',
  'show replies',
  'view replies',
]);

/** Controls that open an empty composer; nothing is sent by them. */
const COMPOSER_LABELS = new Set(['create post', 'new post', 'start a post']);
const X_COMPOSER_TEST_IDS = new Set(['reply', 'SideNav_NewTweet_Button']);
/** Opens the menu with "Repost" and "Quote"; reposting is a second click. */
const X_REPOST_MENU_TEST_ID = 'retweet';
const X_QUOTE_LABEL = 'quote';

const LINK_ROLES = new Set(['', 'link', 'tab']);
const ELLIPSIS_PATTERN = /[….]+/g;
const SPACES_PATTERN = /\s+/g;

function normalizeLabel(label: string): string {
  return label
    .toLowerCase()
    .replace(ELLIPSIS_PATTERN, ' ')
    .replace(SPACES_PATTERN, ' ')
    .trim();
}

function isReadingLink(facts: BrowserElementFacts): boolean {
  if (facts.tag !== 'a' || !LINK_ROLES.has(facts.role)) return false;
  if (facts.isDownload || facts.isSamePageLink || !isAgentPage(facts.href))
    return false;
  const url = new URL(facts.href);
  return !ACTING_LINK_PATTERN.test(`${url.pathname}${url.search}`);
}

function opensXComposer(facts: BrowserElementFacts, label: string): boolean {
  return (
    X_COMPOSER_TEST_IDS.has(facts.testId) ||
    (facts.testId === X_REPOST_MENU_TEST_ID && facts.hasPopup) ||
    (facts.role === 'menuitem' && label === X_QUOTE_LABEL)
  );
}

/**
 * Whether the agent may activate a control without asking. Everything asks
 * unless it is known to only read, navigate or open a composer. The decision
 * comes from the page, never from what the agent says it is doing.
 */
export function canClickWithoutAsking(
  facts: BrowserElementFacts,
  pageUrl: string,
): boolean {
  if (facts.isEditable || isReadingLink(facts)) return true;
  if (facts.isSubmit || facts.isToggle) return false;

  const label = normalizeLabel(facts.name);
  const isOnX = findBrowserSite(new URL(pageUrl).hostname) === 'x';
  if (isOnX && opensXComposer(facts, label)) return true;
  if (facts.tag === 'a') return false;
  if (READING_LABELS.has(label) || COMPOSER_LABELS.has(label)) return true;
  if (!label || ACTION_WORD_PATTERN.test(label)) return false;
  return facts.role === 'tab' || facts.hasPopup;
}
