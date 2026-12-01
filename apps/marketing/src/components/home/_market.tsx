import { Heading } from '@ui/typography/heading';
import { Text } from '@ui/typography/text';
import { getHomeCopy } from '@website-src/i18n/copy/home';
import {
  getPricingCopy,
  getPricingTokens,
} from '@website-src/i18n/copy/pricing';
import {
  DEFAULT_MARKETING_LOCALE,
  type MarketingLocale,
} from '@website-src/i18n/locale-codes';
import { localizeHref } from '@website-src/i18n/marketing-locales';
import Link from 'next/link';
import HomeAppScreenFigure from './_app-screen';
import { localizeAppScreens } from './_assets';

/**
 * The real Trends and Ads pages, then what a scan limit means.
 * What each side holds matches the rows of the pricing page's compare table:
 * every account gets the shared market trends feed, a few scans and the saving
 * and remixing of what they find; a plan adds more scans, rescans of watched
 * competitors and trend videos that play inside Genfeed. The numbers are read
 * from `@genfeedai/pricing`, the same place the API reads them.
 */
export default function HomeMarket({
  locale = DEFAULT_MARKETING_LOCALE,
}: {
  locale?: MarketingLocale;
}): React.ReactElement {
  const copy = getHomeCopy(locale);
  const screens = localizeAppScreens(copy.screens);
  const { scans } = getPricingTokens(locale);
  const writeScans = getPricingCopy(locale).compare.words.scans;

  return (
    <section
      id="market"
      className="gen-section-spacing-lg border-b border-foreground/5"
    >
      <div className="container mx-auto px-6">
        <div className="flex max-w-3xl flex-col gap-5" data-reveal="up">
          <Text className="text-xs font-semibold uppercase tracking-label text-foreground/80">
            {copy.market.eyebrow}
          </Text>
          <Heading
            as="h2"
            className="text-5xl font-semibold leading-[0.98] tracking-[-0.02em] text-foreground sm:text-6xl"
          >
            {copy.market.title}
          </Heading>
          <Text className="max-w-2xl text-base leading-7 text-foreground/80 md:text-lg">
            {copy.market.body}
          </Text>
        </div>

        <div className="mt-12 grid gap-6 lg:grid-cols-2">
          <HomeAppScreenFigure screen={screens.trends} />
          <HomeAppScreenFigure screen={screens.ads} />
        </div>

        <div
          className="mt-12 grid gap-px bg-foreground/10 sm:grid-cols-2"
          data-reveal="up"
        >
          <div className="flex flex-col gap-1 bg-background p-6">
            <Text className="text-sm font-semibold text-foreground">
              {copy.market.everyAccountTitle}
            </Text>
            <Text className="text-sm leading-6 text-foreground/80">
              {copy.market.everyAccountBody(writeScans(scans.free))}
            </Text>
          </div>
          <div className="flex flex-col gap-1 bg-background p-6">
            <Text className="text-sm font-semibold text-foreground">
              {copy.market.planTitle}
            </Text>
            <Text className="text-sm leading-6 text-foreground/80">
              {copy.market.planBody(
                writeScans(scans.pro),
                writeScans(scans.scale),
              )}{' '}
              <Link
                className="font-semibold underline underline-offset-4"
                href={localizeHref('/pricing', locale)}
              >
                {copy.market.seePlans}
              </Link>
            </Text>
          </div>
        </div>
      </div>
    </section>
  );
}
