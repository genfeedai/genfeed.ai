import { fetchKnowledgeBytes } from '@api/collections/contexts/utils/knowledge-bounded-fetch.util';
import { loadMarkup } from '@api/shared/utils/load-markup/load-markup.util';
import type { SearchPageAudit } from '@genfeedai/contracts/interfaces';
import { traced } from '@libs/tracing/traced';

const NO_INDEX = /noindex|\bnone\b/i;
export function isPropertyPage(site: string, page: string) {
  try {
    const url = new URL(page);
    if (
      !['http:', 'https:'].includes(url.protocol) ||
      url.username ||
      url.password ||
      url.port
    )
      return false;
    if (site.startsWith('sc-domain:')) {
      const host = site.slice('sc-domain:'.length);
      return url.hostname === host || url.hostname.endsWith(`.${host}`);
    }
    const prefix = new URL(site);
    return (
      url.origin === prefix.origin && url.pathname.startsWith(prefix.pathname)
    );
  } catch {
    return false;
  }
}

export function inspectSearchHtml(page: string, html: string): SearchPageAudit {
  const $ = loadMarkup(html);
  const title = $('title').first().text().trim();
  const canonical = $('link[rel="canonical"]').attr('href');
  const issues: string[] = [];
  if (!title) issues.push('Missing title');
  if (!$('meta[name="description"]').attr('content')?.trim())
    issues.push('Missing description');
  if ($('h1').length !== 1) issues.push('Expected one H1');
  if (!canonical) issues.push('Missing canonical');
  else if (
    URL.canParse(canonical, page) &&
    new URL(canonical, page).href !== new URL(page).href
  )
    issues.push('Canonical points elsewhere');
  if (
    $('meta[name="robots"],meta[name="googlebot"]')
      .toArray()
      .some((el) => NO_INDEX.test($(el).attr('content') ?? ''))
  )
    issues.push('Noindex');
  if ($('img:not([alt])').length) issues.push('Missing image alt attribute');
  if (!$('script[type="application/ld+json"]').length)
    issues.push('No JSON-LD detected');
  const urls = new Set<string>();
  for (const anchor of $('a[href]').toArray()) {
    const href = $(anchor).attr('href');
    if (!href || !URL.canParse(href, page)) continue;
    const target = new URL(href, page);
    if (
      target.origin === new URL(page).origin &&
      target.pathname !== new URL(page).pathname
    )
      urls.add(target.pathname);
  }
  if (!urls.size) issues.push('No internal links');
  return { page, title, canonical, issues, internalLinks: urls.size };
}

export const auditSearchPage = traced(
  'auditSearchPage',
  async (page: string): Promise<SearchPageAudit> => {
    try {
      const result = await fetchKnowledgeBytes({
        referenceUrl: page,
        maxBytes: 2_000_000,
        timeoutMs: 6000,
      });
      if (result.mimeType !== 'text/html')
        return { page, issues: ['Non-HTML response'] };
      const audit = inspectSearchHtml(page, result.bytes.toString('utf8'));
      if (result.finalUrl !== page) audit.issues.push('Redirected');
      return audit;
    } catch (error) {
      return {
        page,
        issues: [
          error instanceof Error && error.message.includes('(404)')
            ? 'Page returned 404'
            : 'Could not inspect page',
        ],
      };
    }
  },
);
