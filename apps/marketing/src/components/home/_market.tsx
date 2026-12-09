import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { Button } from '@ui/primitives/button';
import {
  GridFrame,
  GridFrameCell,
  GridFrameRow,
} from '@ui/primitives/grid-frame';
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
      className="gen-section-spacing-lg border-b border-border"
    >
      <div className="container mx-auto px-6">
        <div className="flex max-w-3xl flex-col gap-5" data-reveal="up">
          <Text as="p" variant="eyebrow">
            {copy.market.eyebrow}
          </Text>
          <Heading as="h2" size="section">
            {copy.market.title}
          </Heading>
          <Text className="max-w-2xl" variant="lede">
            {copy.market.body}
          </Text>
        </div>

        <div className="mt-12 grid gap-6 lg:grid-cols-2">
          <HomeAppScreenFigure screen={screens.trends} />
          <HomeAppScreenFigure screen={screens.ads} />
        </div>

        <GridFrame className="mt-12" data-reveal="up">
          <GridFrameRow columns={2}>
            <GridFrameCell className="flex flex-col gap-1">
              <Text as="p" size="sm" weight="semibold">
                {copy.market.everyAccountTitle}
              </Text>
              <Text as="p" className="leading-6" color="muted" size="sm">
                {copy.market.everyAccountBody(writeScans(scans.free))}
              </Text>
            </GridFrameCell>
            <GridFrameCell className="flex flex-col gap-1">
              <Text as="p" size="sm" weight="semibold">
                {copy.market.planTitle}
              </Text>
              <Text as="p" className="leading-6" color="muted" size="sm">
                {copy.market.planBody(
                  writeScans(scans.pro),
                  writeScans(scans.scale),
                )}{' '}
                <Button
                  asChild
                  className="text-sm font-semibold underline"
                  size={ButtonSize.INLINE}
                  textTransform="none"
                  variant={ButtonVariant.LINK}
                  withWrapper={false}
                >
                  <Link href={localizeHref('/pricing', locale)}>
                    {copy.market.seePlans}
                  </Link>
                </Button>
              </Text>
            </GridFrameCell>
          </GridFrameRow>
        </GridFrame>
      </div>
    </section>
  );
}
