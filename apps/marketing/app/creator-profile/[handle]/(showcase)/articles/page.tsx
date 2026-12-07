import { stringifyJsonLd } from '@data/json-ld';
import { creatorArticlesPath } from '@genfeedai/contracts/constants';
import { metadata } from '@helpers/media/metadata/metadata.helper';
import type { CreatorRouteProps } from '@props/content/creator.props';
import { EnvironmentService } from '@services/core/environment.service';
import Masonry from '@ui/display/masonry/Masonry';
import { EmptyState } from '@ui/primitives/empty-state';
import CreatorContentCard from '@web-components/creator/CreatorContentCard';
import CreatorGalleryLayout from '@web-components/creator/CreatorGalleryLayout';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { getPublicBrandBySlug } from '../creator-loader';
import { articleItem, getCreatorArticles } from './articles-loader';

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
      title: `Articles not found | ${metadata.name}`,
    };
  }

  const canonicalHandle = brand.slug || handle;
  const name = brand.label?.trim() || `@${canonicalHandle}`;
  const title = `Articles by ${name} | @${canonicalHandle}`;
  const description = `Every article ${name} published with Genfeed, newest first.`;
  const url = `${EnvironmentService.apps.website}${creatorArticlesPath(canonicalHandle)}`;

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

export default async function CreatorArticlesPage({
  params,
}: CreatorRouteProps) {
  const { handle: requestedHandle } = await params;
  const brand = await getPublicBrandBySlug(requestedHandle);

  if (!brand) {
    notFound();
  }

  const handle = brand.slug || requestedHandle;
  const name = brand.label?.trim() || `@${handle}`;
  const articles = await getCreatorArticles(brand.id);
  const url = `${EnvironmentService.apps.website}${creatorArticlesPath(handle)}`;
  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'CollectionPage',
    isPartOf: {
      '@type': 'WebSite',
      name: metadata.name,
      url: metadata.url,
    },
    name: `Articles by ${name}`,
    url,
  };

  return (
    <CreatorGalleryLayout
      brand={brand}
      handle={handle}
      kind="articles"
      subtitle={
        articles.length > 0
          ? `Everything published with Genfeed, newest first. ${articles.length} ${articles.length === 1 ? 'article' : 'articles'}.`
          : 'Everything published with Genfeed, newest first.'
      }
      title={`Articles by ${name}`}
    >
      <script type="application/ld+json">{stringifyJsonLd(jsonLd)}</script>
      {articles.length > 0 ? (
        <Masonry gap={16} isList maxColumns={3} minColumnWidth={280}>
          {articles.map((article) => (
            <CreatorContentCard
              item={articleItem(article, handle)}
              key={article.id}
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
