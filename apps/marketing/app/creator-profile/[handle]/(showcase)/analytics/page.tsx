import { brandAvatarSrc } from '@data/brand-avatar';
import { stringifyJsonLd } from '@data/json-ld';
import { creatorAnalyticsPath } from '@genfeedai/contracts/constants';
import { formatCompactNumberIntl } from '@genfeedai/helpers/formatting/format/format.helper';
import { metadata } from '@helpers/media/metadata/metadata.helper';
import type { CreatorRouteProps } from '@props/content/creator.props';
import { EnvironmentService } from '@services/core/environment.service';
import MetricCard from '@ui/card/metric-card/MetricCard';
import { MetricCardGrid } from '@ui/dashboard/MetricCardGrid';
import ConnectedAccountAvatar from '@ui/display/connected-account/ConnectedAccountAvatar';
import { EmptyState } from '@ui/primitives/empty-state';
import CreatorGalleryLayout from '@web-components/creator/CreatorGalleryLayout';
import CreatorSection from '@web-components/creator/CreatorSection';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { getPublicAnalytics, getPublicBrandBySlug } from '../creator-loader';

export const revalidate = 300;
export const dynamicParams = true;

/** Renders on first request, then caches (see the profile page). */
export function generateStaticParams(): { handle: string }[] {
  return [];
}

export async function generateMetadata({
  params,
}: CreatorRouteProps): Promise<Metadata> {
  const { handle } = await params;
  const brand = await getPublicBrandBySlug(handle);

  if (!brand) {
    return {
      robots: { follow: false, index: false },
      title: `Analytics not found | ${metadata.name}`,
    };
  }

  const canonicalHandle = brand.slug || handle;
  const name = brand.label?.trim() || `@${canonicalHandle}`;
  const title = `Analytics for ${name} | @${canonicalHandle}`;
  const description = `Views, engagements and audience of the posts ${name} published with Genfeed, by platform.`;
  const url = `${EnvironmentService.apps.website}${creatorAnalyticsPath(canonicalHandle)}`;

  return {
    alternates: { canonical: url },
    description,
    openGraph: {
      description,
      images: [{ alt: name, url: brand.bannerUrl || metadata.cards.default }],
      siteName: metadata.name,
      title,
      type: 'website',
      url,
    },
    title,
    twitter: { card: 'summary_large_image', description, title },
  };
}

const count = (value: number | null | undefined): string =>
  value === null || value === undefined ? '–' : formatCompactNumberIntl(value);

/**
 * A creator's public analytics: the reach of every post published with
 * Genfeed, in total and by platform. The numbers come from the connected
 * accounts' own analytics; a creator who turned Public analytics off has no
 * page, the same 404 as a handle that does not exist.
 */
export default async function CreatorAnalyticsPage({
  params,
}: CreatorRouteProps) {
  const { handle: requestedHandle } = await params;
  const brand = await getPublicBrandBySlug(requestedHandle);

  if (!brand) {
    notFound();
  }

  const analytics = await getPublicAnalytics(brand.id);

  if (!analytics) {
    notFound();
  }

  const handle = brand.slug || requestedHandle;
  const name = brand.label?.trim() || `@${handle}`;
  const { platforms, totals } = analytics;
  const url = `${EnvironmentService.apps.website}${creatorAnalyticsPath(handle)}`;
  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'WebPage',
    isPartOf: { '@type': 'WebSite', name: metadata.name, url: metadata.url },
    name: `Analytics for ${name}`,
    url,
  };
  const isEmpty =
    platforms.length === 0 &&
    !totals.views &&
    !totals.engagements &&
    !totals.followers;

  return (
    <CreatorGalleryLayout
      brand={brand}
      handle={handle}
      kind="analytics"
      subtitle="Views, engagements and audience of every post published with Genfeed, by platform. The numbers come from the connected accounts' own analytics."
      title={`Analytics for ${name}`}
    >
      <script type="application/ld+json">{stringifyJsonLd(jsonLd)}</script>
      {isEmpty ? (
        <EmptyState
          description="Nothing has been measured here yet."
          surface="card"
          title="Nothing to show here"
        />
      ) : (
        <div className="space-y-8">
          <CreatorSection title="All platforms" total={1}>
            <MetricCardGrid columns={3}>
              <MetricCard
                label="Followers"
                size="sm"
                value={count(totals.followers)}
              />
              <MetricCard label="Views" size="sm" value={count(totals.views)} />
              <MetricCard
                label="Engagements"
                size="sm"
                value={count(totals.engagements)}
              />
            </MetricCardGrid>
          </CreatorSection>
          <CreatorSection title="By platform" total={platforms.length}>
            <ul
              aria-label="Reach by platform"
              className="divide-y divide-border rounded-lg border border-border bg-card"
            >
              {platforms.map((platform) => {
                const social = brand.socials?.find(
                  (candidate) =>
                    candidate.platform?.toLowerCase() === platform.platform,
                );
                return (
                  <li
                    className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 px-3 py-3"
                    key={platform.platform}
                  >
                    <span className="flex min-w-0 items-center gap-3 text-sm">
                      <ConnectedAccountAvatar
                        account={{
                          avatarUrl: brandAvatarSrc(brand),
                          handle: social?.handle,
                          platform: platform.platform,
                        }}
                        isDecorative
                        size="md"
                      />
                      <span className="truncate">
                        {social?.handle
                          ? `@${social.handle}`
                          : platform.platform}
                      </span>
                    </span>
                    <dl className="flex gap-6 text-sm tabular-nums">
                      <div>
                        <dd className="font-medium text-foreground">
                          {count(platform.followers)}
                        </dd>
                        <dt className="text-xs text-foreground/60">
                          followers
                        </dt>
                      </div>
                      <div>
                        <dd className="font-medium text-foreground">
                          {count(platform.views)}
                        </dd>
                        <dt className="text-xs text-foreground/60">views</dt>
                      </div>
                      <div>
                        <dd className="font-medium text-foreground">
                          {count(platform.engagements)}
                        </dd>
                        <dt className="text-xs text-foreground/60">
                          engagements
                        </dt>
                      </div>
                    </dl>
                  </li>
                );
              })}
            </ul>
          </CreatorSection>
        </div>
      )}
    </CreatorGalleryLayout>
  );
}
