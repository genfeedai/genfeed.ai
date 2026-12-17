import {
  type BuiltInNewsFeed,
  CRYPTO_NEWS_FEEDS,
  GENERAL_NEWS_FEEDS,
  NICHE_NEWS_FEEDS,
} from '@api/collections/news-radar/data/built-in-news-feeds';
import { matchOutlierNiches } from '@genfeedai/helpers';

const MAX_NICHES = 2;
const WORD_SEPARATOR_PATTERN = /[^\p{L}\p{N}]+/u;
const CRYPTO_PATTERN =
  /crypto|bitcoin|\bbtc\b|ethereum|blockchain|web3|on-?chain|\bdefi\b|\bnfts?\b|stablecoin/i;

/**
 * The built-in feeds for a brand's niche terms: those of the two niches its
 * terms name most, or general news when they name none. A phrase counts as a
 * whole (`real estate`) and by its words (`ai content agent`).
 */
export function selectBuiltInNewsFeeds(
  terms: readonly string[],
): readonly BuiltInNewsFeed[] {
  const tags = new Set(
    terms.flatMap((term) => [term, ...term.split(WORD_SEPARATOR_PATTERN)]),
  );
  const isCrypto = terms.some((term) => CRYPTO_PATTERN.test(term));
  const niches = matchOutlierNiches([...tags]).filter(
    (niche) => !(isCrypto && niche === 'finance'),
  );
  const feeds = [
    ...(isCrypto ? CRYPTO_NEWS_FEEDS : []),
    ...niches
      .slice(0, isCrypto ? MAX_NICHES - 1 : MAX_NICHES)
      .flatMap((niche) => NICHE_NEWS_FEEDS[niche]),
  ];
  if (feeds.length === 0) return GENERAL_NEWS_FEEDS;
  return [...new Map(feeds.map((feed) => [feed.url, feed])).values()];
}
