import { getMarketingOgImage } from '@data/marketing-og.data';
import { getAllProductSlugs } from '@data/products.data';
import { metadata } from '@helpers/media/metadata/metadata.helper';
import ProductJsonLd from '@public/[slug]/product-json-ld';
import { getProductBySlugCached } from '@public/[slug]/product-loader';
import ProductPage from '@public/[slug]/product-page';
import { EnvironmentService } from '@services/core/environment.service';
import LazyLoadingFallback from '@ui/loading/fallback/LazyLoadingFallback';
import type { Metadata, ResolvingMetadata } from 'next';
import { notFound } from 'next/navigation';
import { Suspense } from 'react';

export function generateStaticParams() {
  const slugs = getAllProductSlugs();
  return slugs.map((slug) => ({ slug }));
}

export async function generateMetadata(
  { params }: { params: Promise<{ slug: string }> },
  _parent: ResolvingMetadata,
): Promise<Metadata> {
  const { slug } = await params;
  const product = await getProductBySlugCached(slug);

  if (!product) {
    return {
      title: `${metadata.name} | Product Not Found`,
    };
  }

  const title = `${product.seoTitle ?? `${product.name} | ${product.tagline}`} | ${metadata.name}`;
  const description = product.description;
  const url = `${EnvironmentService.apps.website}/${product.slug}`;

  const previousImages = [getMarketingOgImage(`/${slug}`, product.name)];

  return {
    alternates: {
      canonical: url,
    },
    description,
    keywords: [
      product.name,
      product.category,
      ...product.targetAudience,
      'AI content',
      'content creation',
      'social media',
    ],
    openGraph: {
      description,
      images: [...previousImages],
      siteName: metadata.name,
      title,
      type: 'website',
      url,
    },
    title,
    twitter: {
      card: 'summary_large_image',
      description,
      images: [...previousImages],
      title,
    },
  };
}

export default async function ProductPageRoute({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const product = await getProductBySlugCached(slug);

  if (!product) {
    notFound();
  }

  return (
    <>
      <ProductJsonLd product={product} />
      <Suspense fallback={<LazyLoadingFallback variant="grid" />}>
        <ProductPage product={product} />
      </Suspense>
    </>
  );
}
