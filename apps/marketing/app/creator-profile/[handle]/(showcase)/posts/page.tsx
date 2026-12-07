import { stringifyJsonLd } from '@data/json-ld';
import {
  creatorPostsPath,
  creatorProfilePath,
} from '@genfeedai/contracts/constants';
import { metadata } from '@helpers/media/metadata/metadata.helper';
import type { CreatorRouteProps } from '@props/content/creator.props';
import { EnvironmentService } from '@services/core/environment.service';
import { BrandAvatar } from '@ui/primitives/brand-avatar';
import { EmptyState } from '@ui/primitives/empty-state';
import CreatorContentFeed from '@web-components/creator/CreatorContentFeed';
import ProfileSubscribe from '@web-components/profile/ProfileSubscribe';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getPublicBrandBySlug } from '../creator-loader';
import { getCreatorContentItems } from './posts-loader';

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
      title: `Posts not found | ${metadata.name}`,
    };
  }

  const canonicalHandle = brand.slug || handle;
  const name = brand.label?.trim() || `@${canonicalHandle}`;
  const title = `Posts by ${name} | @${canonicalHandle}`;
  const description = `Every post and article ${name} published with Genfeed, newest first.`;
  const url = `${EnvironmentService.apps.website}${creatorPostsPath(canonicalHandle)}`;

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

export default async function CreatorPostsPage({ params }: CreatorRouteProps) {
  const { handle: requestedHandle } = await params;
  const brand = await getPublicBrandBySlug(requestedHandle);

  if (!brand) {
    notFound();
  }

  const handle = brand.slug || requestedHandle;
  const name = brand.label?.trim() || `@${handle}`;
  const items = await getCreatorContentItems(brand.id, handle);
  const url = `${EnvironmentService.apps.website}${creatorPostsPath(handle)}`;
  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'CollectionPage',
    isPartOf: {
      '@type': 'WebSite',
      name: metadata.name,
      url: metadata.url,
    },
    name: `Posts by ${name}`,
    url,
  };

  return (
    <div className="mx-auto w-full max-w-7xl px-4 pb-24 pt-12 sm:px-6">
      <script type="application/ld+json">{stringifyJsonLd(jsonLd)}</script>
      <nav
        aria-label="Breadcrumb"
        className="mb-6 flex items-center gap-1.5 text-sm text-foreground/60"
      >
        <Link
          className="hover:text-foreground"
          href={creatorProfilePath(handle)}
        >
          @{handle}
        </Link>
        <span aria-hidden="true">/</span>
        <span aria-current="page" className="text-foreground/80">
          posts
        </span>
      </nav>
      <header className="mb-10 flex flex-wrap items-end justify-between gap-4">
        <div className="flex max-w-3xl items-center gap-4">
          <BrandAvatar
            alt={`${name} logo`}
            name={name}
            size="xl"
            src={brand.logoUrl}
          />
          <div>
            <h1 className="mb-1 text-3xl font-semibold tracking-tight text-foreground sm:text-4xl">
              Posts by {name}
            </h1>
            <p className="text-base text-foreground/70">
              Everything published with Genfeed, newest first.
            </p>
          </div>
        </div>
        <ProfileSubscribe
          handle={handle}
          layout="compact"
          source="profile"
          sourceRef={brand.id}
        />
      </header>
      {items.length > 0 ? (
        <CreatorContentFeed items={items} />
      ) : (
        <EmptyState
          description="Nothing has been published here yet."
          surface="card"
          title="Nothing to show here"
        />
      )}
    </div>
  );
}
