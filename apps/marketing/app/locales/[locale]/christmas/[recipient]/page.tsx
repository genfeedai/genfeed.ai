import { CHRISTMAS_RECIPIENTS } from '@genfeedai/contracts/constants';
import { fetchEventConfig } from '@web-components/christmas/christmas-api';
import ChristmasLanding from '@web-components/christmas/christmas-landing';
import { buildChristmasMetadata } from '@web-components/christmas/christmas-page-data';
import { getChristmasCopy } from '@website-src/i18n/copy/christmas';
import type { MarketingLocale } from '@website-src/i18n/locale-codes';
import { isLocalizedMarketingLocale } from '@website-src/i18n/locale-pages';
import type { ResolvingMetadata } from 'next';
import { notFound } from 'next/navigation';

type Props = { params: Promise<{ locale?: string; recipient: string }> };
async function resolve({ params }: Props) {
  const { locale = 'en', recipient } = await params;
  if (locale !== 'en' && !isLocalizedMarketingLocale(locale)) notFound();
  const gift = CHRISTMAS_RECIPIENTS.find((r) => r === recipient);
  if (!gift) notFound();
  return { locale: locale as MarketingLocale, recipient: gift };
}

export function generateStaticParams() {
  return CHRISTMAS_RECIPIENTS.map((recipient) => ({ recipient }));
}
export async function generateMetadata(
  props: Props,
  parent: ResolvingMetadata,
) {
  const { locale, recipient } = await resolve(props);
  return buildChristmasMetadata(locale, recipient)({}, parent);
}
export default async function GiftPage(props: Props) {
  const { locale, recipient } = await resolve(props);
  return (
    <ChristmasLanding
      locale={locale}
      copy={getChristmasCopy(locale)}
      recipient={recipient}
      config={await fetchEventConfig('christmas')}
      isStandalone={locale === 'en'}
    />
  );
}
