import type * as cheerio from 'cheerio';

const WHITESPACE_PATTERN = /\s+/g;
// What a company says about itself, as opposed to an Article or a Product.
const COMPANY_TYPE_PATTERN =
  /^(?:Organization|Corporation|LocalBusiness|Brand|WebSite|SoftwareApplication|WebApplication|MobileApplication)$/;

function isCompanyEntry(entry: object): boolean {
  const { '@type': type } = entry as { '@type'?: unknown };
  return (Array.isArray(type) ? type : [type]).some(
    (item) => typeof item === 'string' && COMPANY_TYPE_PATTERN.test(item),
  );
}

/** `description` of an Organization, WebSite or software entry in JSON-LD. */
export function extractStructuredDescription(
  $: cheerio.CheerioAPI,
): string | undefined {
  for (const element of $('script[type="application/ld+json"]').toArray()) {
    try {
      const parsed: unknown = JSON.parse($(element).text());
      const entries = Array.isArray(parsed) ? parsed : [parsed];
      for (const entry of entries.flatMap((item) =>
        item && typeof item === 'object' && '@graph' in item
          ? (item as { '@graph': unknown[] })['@graph']
          : [item],
      )) {
        if (!entry || typeof entry !== 'object' || !isCompanyEntry(entry))
          continue;
        const { description } = entry as { description?: unknown };
        if (typeof description === 'string' && description.trim()) {
          return description.replace(WHITESPACE_PATTERN, ' ').trim();
        }
      }
    } catch {
      // Malformed structured data is skipped; the page text still applies.
    }
  }
  return undefined;
}
