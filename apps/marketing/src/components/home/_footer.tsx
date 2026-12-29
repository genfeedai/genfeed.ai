import { hasPresetPages } from '@data/presets.data';
import type { FooterSection } from '@web-components/footers';
import { SiteFooter } from '@web-components/footers';
import { getChromeCopy } from '@website-src/i18n/copy/chrome';
import {
  DEFAULT_MARKETING_LOCALE,
  type MarketingLocale,
} from '@website-src/i18n/locale-codes';

/**
 * A navigation aid, not a sitemap: one destination per row, no duplicates, and
 * legal links only in the bottom bar. Guarded by `_footer.spec.tsx`.
 *
 * Product and Solutions mirror the topbar's groups, so a page lives under the
 * same heading at the top and the bottom of the site. The six personas stay in
 * the topbar's Use Cases menu; the footer points at their hub instead.
 */
export function getWebsiteSections(
  locale: MarketingLocale = DEFAULT_MARKETING_LOCALE,
): FooterSection[] {
  const { links, sections } = getChromeCopy(locale).footer;

  return [
    {
      links: [
        { href: '/products', label: links.products },
        { href: '/products/publishing', label: links.publishing },
        { href: '/models', label: links.models },
        // Linked once a preset has an example to show: the page 404s before then.
        ...(hasPresetPages()
          ? [{ href: '/presets', label: links.presets }]
          : []),
        { href: '/integrations', label: links.integrations },
        { href: '/tools', label: links.tools },
      ],
      title: sections.product,
    },
    {
      links: [
        // First: the most asked-for destination on the site.
        { href: '/pricing', label: links.pricing },
        { href: '/use-cases', label: links.useCases },
        { href: '/cloud', label: links.cloud },
        { href: '/hire-agents', label: links.hireAgents },
        { href: '/done-with-you', label: links.doneWithYou },
      ],
      title: sections.solutions,
    },
    {
      links: [
        { href: '/developers', label: links.developerHub },
        { href: 'https://docs.genfeed.ai', label: links.docs },
        { href: '/mcp', label: links.mcp },
        { href: '/agent', label: links.agent, opensAgentConnect: true },
        { href: '/self-hosted', label: links.selfHost },
        { href: '/claude', label: links.claude },
        { href: '/skills', label: links.skills },
      ],
      title: sections.developers,
    },
    {
      links: [
        { href: '/about', label: links.about },
        { href: '/affiliates', label: links.affiliates },
        { href: '/blog', label: links.blog },
        { href: '/contact', label: links.contact },
      ],
      title: sections.company,
    },
  ];
}

export const WEBSITE_SECTIONS: FooterSection[] = getWebsiteSections();

export default function HomeFooter({
  locale = DEFAULT_MARKETING_LOCALE,
  giftHub,
}: {
  giftHub?: { href: string; label: string };
  locale?: MarketingLocale;
}): React.ReactElement {
  const sections = getWebsiteSections(locale);
  if (giftHub) sections[0].links.push({ ...giftHub, reloadDocument: true });
  return (
    <SiteFooter
      locale={locale}
      sections={sections}
      showNewsletter
      variant="default"
    />
  );
}
