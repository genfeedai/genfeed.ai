import { stringifyJsonLd } from '@data/json-ld';
import { getMarketingOgImage } from '@data/marketing-og.data';
import { buildGenfeedOrganizationJsonLd } from '@data/organization-jsonld';
import { withBrandSuffix } from '@data/seo-copy';
import {
  getAllUseCaseSlugs,
  getUseCaseAudienceName,
} from '@data/use-cases.data';
import { metadata } from '@helpers/media/metadata/metadata.helper';
import { getUseCaseBySlugCached } from '@public/use-cases/[slug]/use-case-loader';
import UseCasesContent from '@public/use-cases/[slug]/use-cases-content';
import { EnvironmentService } from '@services/core/environment.service';
import LazyLoadingFallback from '@ui/loading/fallback/LazyLoadingFallback';
import type { Metadata, ResolvingMetadata } from 'next';
import { notFound } from 'next/navigation';
import { Suspense } from 'react';

export function generateStaticParams() {
  return getAllUseCaseSlugs().map((slug) => ({ slug }));
}

export { getUseCaseAudienceName };

export function buildUseCaseBreadcrumbJsonLd(
  audienceName: string,
  url: string,
) {
  return {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: [
      {
        '@type': 'ListItem',
        item: 'https://genfeed.ai',
        name: 'Home',
        position: 1,
      },
      {
        '@type': 'ListItem',
        item: url,
        name: `For ${audienceName}`,
        position: 2,
      },
    ],
  };
}

export async function generateMetadata(
  { params }: { params: Promise<{ slug: string }> },
  _parent: ResolvingMetadata,
): Promise<Metadata> {
  const { slug } = await params;
  const useCase = await getUseCaseBySlugCached(slug);
  if (!useCase) {
    notFound();
  }

  const audienceName = getUseCaseAudienceName(useCase);
  const title = withBrandSuffix(useCase.seoTitle);
  const description = useCase.seoDescription;
  const url = `${EnvironmentService.apps.website}/use-cases/${slug}`;

  const previousImages = [
    getMarketingOgImage(`/use-cases/${slug}`, audienceName),
  ];

  return {
    alternates: { canonical: url },
    description,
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

export default async function UseCasesPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;

  const useCase = await getUseCaseBySlugCached(slug);
  if (!useCase) {
    notFound();
  }

  const audienceName = getUseCaseAudienceName(useCase);
  const url = `${EnvironmentService.apps.website}/use-cases/${slug}`;
  const description = useCase.seoDescription;

  const useCaseJsonLd = {
    '@context': 'https://schema.org',
    '@type': 'Service',
    audience: { '@type': 'Audience', audienceType: audienceName },
    description,
    name: `Genfeed for ${audienceName}`,
    provider: buildGenfeedOrganizationJsonLd(),
    url,
  };

  const breadcrumbJsonLd = buildUseCaseBreadcrumbJsonLd(audienceName, url);

  return (
    <>
      <script type="application/ld+json">
        {stringifyJsonLd(useCaseJsonLd)}
      </script>
      <script type="application/ld+json">
        {stringifyJsonLd(breadcrumbJsonLd)}
      </script>
      <Suspense fallback={<LazyLoadingFallback variant="grid" />}>
        <UseCasesContent useCase={useCase} />
      </Suspense>
    </>
  );
}
