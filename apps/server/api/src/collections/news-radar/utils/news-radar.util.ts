import { createHash } from 'node:crypto';
import type { NewsCandidate } from '@api/collections/news-radar/interfaces/news-radar.interfaces';
import { matchedNicheTerms } from '@api/collections/trends/utils/brand-niche.util';
import { htmlToText } from '@api/shared/utils/html-to-text/html-to-text.util';
import type { INewsItem } from '@genfeedai/contracts/interfaces';

const HOST_PREFIX_PATTERN = /^www\./;
const TRAILING_SLASHES_PATTERN = /\/+$/;
/** A feed may carry the whole story as its summary; a card and a prompt do not. */
const MAX_SUMMARY_LENGTH = 1000;
const TRACKING_PARAM_PATTERN = /^(?:utm_.+|fbclid|gclid|mc_cid|mc_eid)$/i;

/**
 * One key per story, whichever feed or search it came from: tracking
 * parameters, the fragment, `www.` and the scheme do not make a new story.
 * Null for anything that is not a web page.
 */
export function canonicalNewsUrl(value: string): string | null {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  for (const name of [...url.searchParams.keys()]) {
    if (TRACKING_PARAM_PATTERN.test(name)) url.searchParams.delete(name);
  }
  url.searchParams.sort();
  const host = url.host.replace(HOST_PREFIX_PATTERN, '');
  const path = url.pathname.replace(TRAILING_SLASHES_PATTERN, '');
  const query = url.searchParams.toString();
  return `${host}${path}${query ? `?${query}` : ''}`;
}

/** A feed's summary as short plain text. */
export function toNewsSummary(
  html: string | null | undefined,
): string | undefined {
  return htmlToText(html).slice(0, MAX_SUMMARY_LENGTH) || undefined;
}

function publishedTime(item: { publishedAt?: string }): number {
  const time = item.publishedAt ? Date.parse(item.publishedAt) : Number.NaN;
  return Number.isFinite(time) ? time : 0;
}

/**
 * Joins the copies of one story, then orders by how many niche terms it
 * mentions and how new it is. A feed the brand chose stays listed when nothing
 * matches; it only ranks below what does.
 */
export function rankNews(
  candidates: NewsCandidate[],
  nicheTerms: string[],
): INewsItem[] {
  const byUrl = new Map<string, INewsItem>();
  for (const candidate of candidates) {
    const key = canonicalNewsUrl(candidate.url);
    if (!key) continue;
    const mentioned = matchedNicheTerms(
      { description: candidate.summary, title: candidate.title },
      nicheTerms,
    );
    const known = byUrl.get(key);
    const found = new Set([
      ...mentioned,
      ...candidate.matchedTerms,
      ...(known?.matchedTerms ?? []),
    ]);
    byUrl.set(key, {
      // The first copy wins: the caller lists the brand's own feeds first.
      ...(known ?? {
        ...candidate,
        id: createHash('sha256').update(key).digest('hex').slice(0, 24),
      }),
      matchedTerms: nicheTerms.filter((term) => found.has(term)),
    });
  }
  return [...byUrl.values()].sort(
    (a, b) =>
      b.matchedTerms.length - a.matchedTerms.length ||
      publishedTime(b) - publishedTime(a),
  );
}
