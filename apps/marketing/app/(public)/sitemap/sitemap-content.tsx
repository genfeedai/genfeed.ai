import { publicGifts } from '@data/gifts.server';
import { hasPresetPages } from '@data/presets.data';
import { IS_YOUTUBE_OUTLIERS_PAUSED } from '@genfeedai/contracts';
import { Text } from '@ui/typography/text';
import PageLayout from '@web-components/PageLayout';
import {
  LOCALIZED_PAGES,
  localizedPath,
  MARKETING_LOCALE_LABELS,
} from '@website-src/i18n/marketing-locales';
import Link from 'next/link';

type DirectoryLink = {
  readonly href: string;
  readonly label: string;
};

type DirectorySection = {
  readonly links: readonly DirectoryLink[];
  readonly title: string;
};

/**
 * Every public destination on the site, grouped.
 *
 * The global footer is a navigation aid — four groups, one destination per row
 * — so it deliberately carries only the paths most visitors need. This page is
 * the complete index behind it: hub pages (`/vs`, `/tools`, `/use-cases`,
 * `/integrations`) link their own children, so listing the hub here keeps every
 * page underneath it reachable by an internal link.
 *
 * `sitemap-content.spec.tsx` asserts this stays aligned with `app/sitemap.ts`,
 * so a route added to the XML sitemap cannot silently skip the directory.
 */
export const SITE_DIRECTORY: readonly DirectorySection[] = [
  {
    links: [
      { href: '/products', label: 'All products' },
      { href: '/models', label: 'Models' },
      { href: '/workflows/fashion-camera-loop', label: 'Fashion Camera Loop' },
      ...(hasPresetPages() ? [{ href: '/presets', label: 'Presets' }] : []),
      { href: '/calendar', label: 'Calendar' },
      { href: '/research', label: 'Research' },
      { href: '/hire-agents', label: 'Hire agents' },
      { href: '/brand-os', label: 'Brand OS' },
      { href: '/features', label: 'All features' },
    ],
    title: 'Product',
  },
  {
    links: [
      { href: '/agent', label: 'Genfeed Agent' },
      { href: '/developers', label: 'Developers' },
      { href: '/mcp', label: 'MCP server' },
      { href: '/mcp/schedule-social-posts', label: 'Schedule posts with MCP' },
      { href: '/skills', label: 'Agent skills' },
      { href: '/claude', label: 'Claude' },
      { href: '/claude-code', label: 'Claude Code' },
      { href: '/claude-cowork', label: 'Claude Cowork' },
      { href: '/chatgpt', label: 'ChatGPT' },
      { href: '/codex', label: 'Codex' },
      { href: '/cursor', label: 'Cursor' },
      { href: '/gemini', label: 'Gemini CLI' },
      { href: '/openclaw', label: 'OpenClaw' },
      { href: '/hermes', label: 'Hermes' },
      { href: '/grok', label: 'Grok' },
      { href: '/grok-bot', label: 'Grok Bot' },
      { href: '/muse', label: 'Meta Muse' },
      { href: '/extension', label: 'Chrome extension' },
      { href: '/integrations', label: 'Integrations' },
      { href: '/self-hosted', label: 'Self-hosted' },
      { href: '/cloud', label: 'Cloud' },
      { href: '/desktop', label: 'Desktop app' },
      { href: '/mobile', label: 'Mobile app' },
      { href: '/docs', label: 'Documentation' },
    ],
    title: 'Agent and developers',
  },
  {
    links: [
      { href: '/use-cases', label: 'Use cases' },
      { href: '/use-cases/creators', label: 'For creators' },
      { href: '/use-cases/agencies', label: 'For agencies' },
      { href: '/use-cases/ai-influencers', label: 'For AI influencers' },
      { href: '/experts', label: 'For experts' },
      { href: '/vs', label: 'Genfeed vs alternatives' },
      { href: '/best', label: 'Best AI content tools' },
      ...Array.from(publicGifts.values())
        .filter((page) => page.locale === 'en')
        .map((page) => ({ href: page.path, label: page.title })),
      { href: '/christmas', label: LOCALIZED_PAGES['/christmas'].title },
      {
        href: '/christmas/photos',
        label: LOCALIZED_PAGES['/christmas/photos'].title,
      },
      { href: '/tools', label: 'Free tools' },
      { href: '/tools/ai-model-selector', label: 'Free AI model selector' },
      ...(IS_YOUTUBE_OUTLIERS_PAUSED
        ? []
        : [
            {
              href: '/tools/youtube-outliers',
              label: 'Free YouTube outlier finder',
            },
          ]),
    ],
    title: 'Solutions and comparisons',
  },
  {
    links: [
      { href: '/pricing', label: 'Pricing' },
      { href: '/affiliates', label: 'Affiliates' },
      { href: '/blog', label: 'Blog' },
      { href: '/community/articles', label: 'Articles' },
      { href: '/community', label: 'Community' },
      { href: '/@genfeedai', label: 'Genfeed on Genfeed' },
      { href: '/changelog', label: 'Changelog' },
      { href: '/newsletter', label: 'Newsletter' },
      { href: '/posts', label: 'Posts by ingredient' },
      { href: '/benchmark', label: 'Benchmark' },
      { href: '/faq', label: 'FAQ' },
      { href: '/about', label: 'About' },
      { href: '/contact', label: 'Contact' },
    ],
    title: 'Resources and company',
  },
  {
    // One link per translated page and language, so a translation has an
    // internal link until the pages carry a language switcher.
    links: Object.entries(LOCALIZED_PAGES).flatMap(([path, page]) =>
      page.locales.map((locale) => ({
        href: localizedPath(path, locale),
        label: `${page.title}: ${MARKETING_LOCALE_LABELS[locale]}`,
      })),
    ),
    title: 'Languages',
  },
];

export default function SitemapContent(): React.ReactElement {
  return (
    <PageLayout
      compact
      description="Every public page on genfeed.ai, in one place."
      title="Sitemap"
    >
      <section className="container mx-auto px-6 pb-24">
        <div className="grid grid-cols-1 gap-12 sm:grid-cols-2 lg:grid-cols-4">
          {SITE_DIRECTORY.map((section) => (
            <div key={section.title}>
              <Text as="h2" variant="eyebrow" size="xs">
                {section.title}
              </Text>
              <ul className="mt-5 space-y-3">
                {section.links.map((link) => {
                  // Leave the document containing public analytics behind.
                  const Destination = publicGifts.has(link.href) ? 'a' : Link;
                  return (
                    <li key={link.href}>
                      <Destination
                        className="text-sm text-foreground transition-colors hover:text-primary"
                        href={link.href}
                      >
                        {link.label}
                      </Destination>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </div>
      </section>
    </PageLayout>
  );
}
