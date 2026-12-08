import { stringifyJsonLd } from '@data/json-ld';
import { MARKETING_OG_SIZE } from '@data/marketing-og.data';
import { getModelBenchmarkSummary } from '@public/models/[slug]/model-benchmark-loader';
import ModelDetailContent from '@public/models/[slug]/model-detail-content';
import { getPublicModelDetail } from '@public/models/[slug]/model-detail-loader';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

export const revalidate = 300;

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const model = await getPublicModelDetail(slug);

  if (!model) {
    return {
      robots: { follow: false, index: false },
      title: 'Model not found | Genfeed.ai',
    };
  }

  const title = `${model.label} Pricing & Providers | Genfeed.ai`;
  const description =
    model.description ??
    `Compare live ${model.label} (${model.key}) pricing, promotions, and provider routing across Replicate, fal.ai, and more on Genfeed.`;
  const canonicalUrl = `https://genfeed.ai/models/${model.slug}`;
  const ogImageUrl = `https://genfeed.ai/og/models/${model.slug}`;

  return {
    alternates: { canonical: canonicalUrl },
    description,
    openGraph: {
      description,
      images: [
        {
          alt: `${model.label} live pricing and multi-provider routing on Genfeed.ai`,
          height: MARKETING_OG_SIZE.height,
          url: ogImageUrl,
          width: MARKETING_OG_SIZE.width,
        },
      ],
      siteName: 'Genfeed.ai',
      title,
      type: 'website',
      url: canonicalUrl,
    },
    title,
    twitter: {
      card: 'summary_large_image',
      description,
      images: [ogImageUrl],
      title,
    },
  };
}

export default async function ModelDetailPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<React.ReactElement> {
  const { slug } = await params;
  const model = await getPublicModelDetail(slug);

  if (!model) {
    notFound();
  }

  const benchmark = await getModelBenchmarkSummary(model.key, model.category);

  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'SoftwareApplication',
    applicationCategory: 'MultimediaApplication',
    description:
      model.description ??
      `${model.label} (${model.key}) on Genfeed multi-provider router.`,
    identifier: model.key,
    name: model.label,
    operatingSystem: 'Web',
    url: `https://genfeed.ai/models/${model.slug}`,
  };

  return (
    <>
      <script type="application/ld+json">{stringifyJsonLd(jsonLd)}</script>
      <ModelDetailContent benchmark={benchmark} model={model} />
    </>
  );
}
