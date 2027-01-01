import { getModelPrices } from '@data/model-prices-loader';
import FAQContent from '@public/faq/faq-content';
import {
  buildFaqJsonLd,
  buildFaqMetadata,
  FAQ_PATH,
} from '@public/faq/faq-page-data';
import {
  isLocalizedMarketingLocale,
  isPageLocalized,
  localesForPath,
} from '@website-src/i18n/marketing-locales';
import type { Metadata, ResolvingMetadata } from 'next';
import { notFound } from 'next/navigation';

/** As long as the API keeps prices: a changed one shows within about two hours. */
export const revalidate = 3600;

interface LocaleFaqPageProps {
  params: Promise<{ locale: string }>;
}

async function resolveLocale(params: LocaleFaqPageProps['params']) {
  const { locale } = await params;
  if (
    !(isLocalizedMarketingLocale(locale) && isPageLocalized(FAQ_PATH, locale))
  ) {
    notFound();
  }
  return locale;
}

export function generateStaticParams() {
  return localesForPath(FAQ_PATH).map((locale) => ({ locale }));
}

export async function generateMetadata(
  { params }: LocaleFaqPageProps,
  parent: ResolvingMetadata,
): Promise<Metadata> {
  const locale = await resolveLocale(params);
  const previousImages = (await parent).openGraph?.images || [];

  return buildFaqMetadata(locale, previousImages);
}

export default async function LocaleFaqPage({ params }: LocaleFaqPageProps) {
  const locale = await resolveLocale(params);
  const prices = await getModelPrices();

  return (
    <>
      <script type="application/ld+json">
        {buildFaqJsonLd(locale, prices)}
      </script>
      <FAQContent locale={locale} prices={prices} />
    </>
  );
}
