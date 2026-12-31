import type { TrendingVideoDocument } from '@api/collections/trends/schemas/trending-video.schema';
import { Timeframe } from '@genfeedai/contracts';

const LEADING_HASH_PATTERN = /^#/;
const NON_WORD_CHARS_PATTERN = /[^\p{L}\p{N}\s]/gu;
const WHITESPACE_RUNS_PATTERN = /\s+/g;
const WHITESPACE_CHARS_PATTERN = /\s/g;

const BRAND_NICHE_MAX_QUERIES = 3;
const BRAND_NICHE_MAX_FALLBACK_MATCH_TERMS = 12;

const STOP_WORDS = new Set([
  'a',
  'about',
  'all',
  'an',
  'and',
  'are',
  'as',
  'at',
  'be',
  'best',
  'by',
  'every',
  'for',
  'from',
  'get',
  'help',
  'helps',
  'here',
  'in',
  'into',
  'is',
  'it',
  'just',
  'make',
  'more',
  'new',
  'now',
  'of',
  'on',
  'or',
  'our',
  'that',
  'the',
  'there',
  'this',
  'to',
  'today',
  'we',
  'with',
  'you',
  'your',
]);

export interface BrandNicheInput {
  categories?: string[];
  description?: string | null;
  hashtags?: string[];
  keywords?: string[];
  text?: string | null;
}

export function brandNicheInputFrom(
  brand: { description?: string | null; text?: string | null },
  preferences?: {
    categories?: string[];
    hashtags?: string[];
    keywords?: string[];
  } | null,
): BrandNicheInput {
  return {
    categories: preferences?.categories,
    description: brand.description,
    hashtags: preferences?.hashtags,
    keywords: preferences?.keywords,
    text: brand.text,
  };
}

function normalizeTerm(value: string): string {
  return value
    .replace(LEADING_HASH_PATTERN, '')
    .replace(NON_WORD_CHARS_PATTERN, ' ')
    .replace(WHITESPACE_RUNS_PATTERN, ' ')
    .trim()
    .toLowerCase();
}

function tokenize(value: string): string[] {
  return normalizeTerm(value)
    .split(' ')
    .filter((token) => token && !STOP_WORDS.has(token));
}

function uniqueTerms(values: string[] | undefined): string[] {
  return [
    ...new Set(
      (values ?? []).map(normalizeTerm).filter((value) => value.length > 1),
    ),
  ];
}

function extractExplicitTerms(input: BrandNicheInput): string[] {
  return [
    ...new Set([
      ...uniqueTerms(input.keywords),
      ...uniqueTerms(input.hashtags),
      ...uniqueTerms(input.categories),
    ]),
  ];
}

function extractFallbackTokens(input: BrandNicheInput): string[] {
  const fromDescription = input.description ? tokenize(input.description) : [];
  if (fromDescription.length >= 2 || !input.text) {
    return [...new Set(fromDescription)];
  }
  return [...new Set([...fromDescription, ...tokenize(input.text)])];
}

/**
 * What a paid search may ask for: only what the brand set itself. Words cut
 * from a description ("genfeed content studio everything") find unrelated
 * videos at the same price.
 */
export function buildBrandNichePaidQueries(input: BrandNicheInput): string[] {
  return extractExplicitTerms(input).slice(0, BRAND_NICHE_MAX_QUERIES);
}

/**
 * Search queries that describe a brand's niche, strongest signal first:
 * explicit keywords, then hashtags, then categories. A brand that has not set
 * any of those falls back to the leading words of its description (and brand
 * text when the description is sparse) so a connected brand still gets niche
 * results instead of a generic viral feed.
 */
export function buildBrandNicheQueries(input: BrandNicheInput): string[] {
  const queries = buildBrandNichePaidQueries(input);
  if (queries.length === 0) {
    const words = extractFallbackTokens(input).slice(0, 4);
    if (words.length > 0) {
      queries.push(words.join(' '));
    }
  }
  return queries;
}

/**
 * Match terms for filtering trends and videos against a brand's niche.
 * Explicit keywords, hashtags, and categories stay intact as multi-word phrases;
 * prose description fallbacks split into individual meaningful tokens so a
 * tagline does not require every word to co-occur in a single trend topic.
 */
export function buildBrandNicheMatchTerms(input: BrandNicheInput): string[] {
  const explicit = extractExplicitTerms(input);
  if (explicit.length > 0) {
    return explicit;
  }
  return extractFallbackTokens(input)
    .filter((token) => token.length >= 3 || token === 'ai')
    .slice(0, BRAND_NICHE_MAX_FALLBACK_MATCH_TERMS);
}

function videoSearchText(video: TrendingVideoDocument): string {
  return [video.title, video.description, video.hook, ...(video.hashtags ?? [])]
    .filter((part): part is string => typeof part === 'string')
    .join(' ');
}

/**
 * The brand's niche terms a video mentions in its caption or hashtags. A term
 * matches when every one of its words appears (`ai` only as a whole word) or
 * when it appears run together as a hashtag (`#aiinfluencers`).
 */
export function matchedNicheTerms(
  video: TrendingVideoDocument,
  terms: string[],
): string[] {
  const text = normalizeTerm(videoSearchText(video));
  if (!text) {
    return [];
  }
  const words = new Set(text.split(' '));
  const hashtags = (video.hashtags ?? []).map((tag) =>
    normalizeTerm(tag).replace(WHITESPACE_CHARS_PATTERN, ''),
  );
  const matched: string[] = [];
  for (const term of terms) {
    const termWords = tokenize(term);
    if (termWords.length === 0) {
      continue;
    }
    const hasAllWords = termWords.every((word) =>
      word === 'ai' ? words.has(word) : text.includes(word),
    );
    const compactTerm = termWords.join('');
    // Hashtags run words together; a short term would match inside any word.
    const isHashtagMatch =
      compactTerm.length >= 5 &&
      hashtags.some((tag) => tag.includes(compactTerm));
    if (hasAllWords || isHashtagMatch) {
      matched.push(term);
    }
  }
  return matched;
}

/** How many of the brand's niche terms a video mentions. */
export function countNicheTermMatches(
  video: TrendingVideoDocument,
  terms: string[],
): number {
  return matchedNicheTerms(video, terms).length;
}

/** Whether a trend's topic, sample or hashtags mention at least one of the terms. */
export function trendMatchesNiche(
  trend: {
    metadata?: { hashtags?: string[]; sampleContent?: string };
    topic: string;
  },
  terms: string[],
): boolean {
  return (
    countNicheTermMatches(
      {
        description: trend.metadata?.sampleContent,
        hashtags: trend.metadata?.hashtags,
        title: trend.topic,
      },
      terms,
    ) > 0
  );
}

/**
 * Relevance first, engagement second. Callers decide what is eligible; this
 * only orders. A video that came back from searching
 * the brand's niche counts as one match on its own, so TikTok's own search
 * ranking is kept even when a caption is empty or only an emoji.
 */
export function rankBrandVideos(
  videos: TrendingVideoDocument[],
  terms: string[],
): TrendingVideoDocument[] {
  return videos
    .map((video) => ({
      engagement: video.viralScore ?? 0,
      relevance:
        countNicheTermMatches(video, terms) * 2 +
        (typeof video.nicheQuery === 'string' ? 1 : 0),
      video,
      views: video.viewCount ?? 0,
    }))
    .sort(
      (a, b) =>
        b.relevance - a.relevance ||
        b.engagement - a.engagement ||
        b.views - a.views,
    )
    .map((item) => item.video);
}

/** The windows Discovery reads: a day, three days or a week. */
export const TIMEFRAME_HOURS: Partial<Record<Timeframe, number>> = {
  [Timeframe.D7]: 168,
  [Timeframe.H24]: 24,
  [Timeframe.H72]: 72,
};

/** Keeps a video only when it was published inside the requested window. */
export function isWithinTimeframe(
  video: TrendingVideoDocument,
  timeframe?: Timeframe,
  now: number = Date.now(),
): boolean {
  const hours = timeframe ? TIMEFRAME_HOURS[timeframe] : undefined;
  if (!hours) {
    return true;
  }
  const publishedAt = video.publishedAt
    ? new Date(video.publishedAt).getTime()
    : Number.NaN;
  return Number.isFinite(publishedAt) && publishedAt >= now - hours * 3600000;
}
