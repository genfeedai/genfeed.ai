import { getModelPrices } from '@data/model-prices-loader';
import PricingContent from '@public/pricing/pricing-content';
import {
  buildPricingJsonLdScript,
  buildPricingMetadata,
  PRICING_PATH,
} from '@public/pricing/pricing-page-data';
import {
  isLocalizedMarketingLocale,
  isPageLocalized,
  localesForPath,
} from '@website-src/i18n/marketing-locales';
import type { Metadata, ResolvingMetadata } from 'next';
import { notFound } from 'next/navigation';

/** As long as the API keeps prices: a changed one shows within about two hours. */
export const revalidate = 3600;

interface LocalePricingPageProps {
  params: Promise<{ locale: string }>;
}

async function resolveLocale(params: LocalePricingPageProps['params']) {
  const { locale } = await params;
  if (
    !(
      isLocalizedMarketingLocale(locale) &&
      isPageLocalized(PRICING_PATH, locale)
    )
  ) {
    notFound();
  }
  return locale;
}

export function generateStaticParams() {
  return localesForPath(PRICING_PATH).map((locale) => ({ locale }));
}

export async function generateMetadata(
  { params }: LocalePricingPageProps,
  parent: ResolvingMetadata,
): Promise<Metadata> {
  const locale = await resolveLocale(params);

  return buildPricingMetadata(locale)({}, parent);
}

export default async function LocalePricingPage({
  params,
}: LocalePricingPageProps) {
  const locale = await resolveLocale(params);

  return (
    <>
      <script type="application/ld+json">
        {buildPricingJsonLdScript(locale)}
      </script>
      <PricingContent locale={locale} prices={await getModelPrices()} />
    </>
  );
}
