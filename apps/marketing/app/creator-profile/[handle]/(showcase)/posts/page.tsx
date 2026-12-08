import { stringifyJsonLd } from '@data/json-ld';
import { creatorPostsPath } from '@genfeedai/contracts/constants';
import { metadata } from '@helpers/media/metadata/metadata.helper';
import type { CreatorRouteProps } from '@props/content/creator.props';
import { EnvironmentService } from '@services/core/environment.service';
import Masonry from '@ui/display/masonry/Masonry';
import { EmptyState } from '@ui/primitives/empty-state';
import CreatorGalleryLayout from '@web-components/creator/CreatorGalleryLayout';
import CreatorWallTile from '@web-components/creator/CreatorWallTile';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { getPublicBrandBySlug } from '../creator-loader';
import { getCreatorPosts } from './posts-loader';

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
  const description = `Every post ${name} published with Genfeed, newest first.`;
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
  const posts = await getCreatorPosts(brand.id);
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
    <CreatorGalleryLayout
      brand={brand}
      handle={handle}
      kind="posts"
      subtitle={
        posts.length > 0
          ? `Everything published with Genfeed, newest first. ${posts.length} ${posts.length === 1 ? 'post' : 'posts'}.`
          : 'Everything published with Genfeed, newest first.'
      }
      title={`Posts by ${name}`}
    >
      <script type="application/ld+json">{stringifyJsonLd(jsonLd)}</script>
      {posts.length > 0 ? (
        <Masonry gap={12} isList maxColumns={5} minColumnWidth={200}>
          {posts.map((post) => (
            <CreatorWallTile
              brand={brand}
              handle={handle}
              key={post.id}
              post={post}
            />
          ))}
        </Masonry>
      ) : (
        <EmptyState
          description="Nothing has been published here yet."
          surface="card"
          title="Nothing to show here"
        />
      )}
    </CreatorGalleryLayout>
  );
}
