import type { AgentStrategyOpportunityDocument } from '@api/collections/agent-strategies/schemas/agent-strategy-opportunity.schema';
import type { TrendSourceItem } from '@api/collections/trends/interfaces/trend.interfaces';
import { UNTRUSTED_USER_DATA_FRAMING } from '@api/services/agent-orchestrator/utils/agent-untrusted-content.util';
import type { INewsItem } from '@genfeedai/contracts/interfaces';
import { readRecord } from '@genfeedai/utils/data/extract.util';

export const HIGH_PERFORMING_HOOK_TRIGGER = 'high-performing-hook';
export const NEWS_TRIGGER = 'news';

const MAX_SOURCE_POSTS = 3;
/** Leaves room for the author and quotes: the writer caps a line at 500. */
const MAX_SOURCE_TEXT_LENGTH = 400;

/** A post behind a trend, as stored in the opportunity's metadata. */
export type OpportunitySourcePost = {
  authorHandle?: string;
  sourceUrl: string;
  text: string;
};

function toSingleLine(value: string): string {
  return Array.from(value.replace(/\s+/g, ' ').trim())
    .slice(0, MAX_SOURCE_TEXT_LENGTH)
    .join('');
}

export function toOpportunitySourcePosts(
  items: TrendSourceItem[],
): OpportunitySourcePost[] {
  return items
    .map((item) => ({
      ...(item.authorHandle ? { authorHandle: item.authorHandle } : {}),
      sourceUrl: item.sourceUrl,
      text: toSingleLine(item.text || item.title || ''),
    }))
    .filter((post) => post.text.length > 0)
    .slice(0, MAX_SOURCE_POSTS);
}

/** A news story, as stored in the opportunity's metadata. */
export type OpportunityNewsStory = Pick<
  INewsItem,
  'sourceName' | 'summary' | 'title' | 'url'
>;

export function toOpportunityNewsStory(item: INewsItem): OpportunityNewsStory {
  return {
    ...(item.sourceName ? { sourceName: toSingleLine(item.sourceName) } : {}),
    ...(item.summary ? { summary: toSingleLine(item.summary) } : {}),
    title: toSingleLine(item.title),
    url: item.url,
  };
}

function buildNewsContext(value: unknown): string[] {
  const story = readRecord(value);
  const { sourceName, summary, title, url } = story;
  if (typeof title !== 'string' || typeof url !== 'string') return [];
  return [
    "The topic is a news story. Give this brand's own point of view on it instead of repeating the headline. State only facts the story gives, and include its link.",
    UNTRUSTED_USER_DATA_FRAMING,
    `Story title: ${JSON.stringify(title)}`,
    ...(typeof summary === 'string'
      ? [`Story summary: ${JSON.stringify(summary)}`]
      : []),
    ...(typeof sourceName === 'string'
      ? [`Story source: ${JSON.stringify(sourceName)}`]
      : []),
    `Story link: ${url}`,
  ];
}

function readSourceTexts(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((post) => readRecord(post).text)
    .filter((text): text is string => typeof text === 'string')
    .map(toSingleLine)
    .filter((text) => text.length > 0);
}

/**
 * What the writer must know about an opportunity beyond its topic: the posts
 * behind a trend, the news story it reacts to, or that the topic is an opening
 * that already did well. Each entry is one prompt line.
 */
export function buildOpportunityBriefContext(
  opportunity: Pick<AgentStrategyOpportunityDocument, 'metadata'>,
): string[] {
  const metadata = readRecord(opportunity.metadata);

  if (
    metadata.trigger === HIGH_PERFORMING_HOOK_TRIGGER &&
    typeof metadata.hook === 'string'
  ) {
    return [
      "The topic is the opening line of one of this brand's own posts that did well.",
      'Write a new post on the same subject with a new angle and a new opening. Do not repeat that line.',
    ];
  }

  if (metadata.trigger === NEWS_TRIGGER) {
    return buildNewsContext(metadata.story);
  }

  const texts = readSourceTexts(metadata.sourcePosts);
  if (texts.length === 0) return [];
  return [
    "The topic is a current trend. Give this brand's own take on it. Do not copy, quote or name the posts below, and do not state their claims as facts.",
    UNTRUSTED_USER_DATA_FRAMING,
    ...texts.map((text) => `Post about the trend: ${JSON.stringify(text)}`),
  ];
}
