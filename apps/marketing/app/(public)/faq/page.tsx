import { getModelPrices } from '@data/model-prices-loader';
import FAQContent from '@public/faq/faq-content';
import type { Metadata, ResolvingMetadata } from 'next';
import { buildFaqJsonLd, buildFaqMetadata } from './faq-page-data';

/** As long as the API keeps prices: a changed one shows within about two hours. */
export const revalidate = 3600;

export async function generateMetadata(
  _params: unknown,
  parent: ResolvingMetadata,
): Promise<Metadata> {
  const previousImages = (await parent).openGraph?.images || [];

  return buildFaqMetadata('en', previousImages);
}

export default async function FAQPage() {
  const prices = await getModelPrices();

  return (
    <>
      <script type="application/ld+json">{buildFaqJsonLd('en', prices)}</script>
      <FAQContent prices={prices} />
    </>
  );
}
