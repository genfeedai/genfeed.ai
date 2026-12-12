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
import { HOME_TREND_ADS, HOME_TREND_WALL } from './_assets';
import HomeTrendScene from './_trend-scene';

/**
 * A wall of what is trending in the niche and the ads made from it, then
 * what a scan limit means.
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
  const { scans } = getPricingTokens(locale);
  const writeScans = getPricingCopy(locale).compare.words.scans;

  return (
    <section
      id="market"
      className="gen-section-spacing-lg border-b border-border"
    >
      <div className="container mx-auto px-6">
        <div className="flex max-w-3xl flex-col gap-5" data-reveal="up">
          <Text as="p" variant="eyebrow" color="gray-800">
            {copy.market.eyebrow}
          </Text>
          <Heading as="h2" size="section">
            {copy.market.title}
          </Heading>
          <Text className="max-w-2xl" variant="lede">
            {copy.market.body}
          </Text>
        </div>

        <HomeTrendScene
          adImages={HOME_TREND_ADS}
          ads={copy.market.ads}
          // Only the strings the scene shows: the market copy also holds
          // formatter functions, which a Server Component cannot hand to a
          // Client Component (the static build fails on them).
          copy={{
            adsCaption: copy.market.adsCaption,
            remixAnother: copy.market.remixAnother,
            remixedChip: copy.market.remixedChip,
            remixedFrom: copy.market.remixedFrom,
            sendRemix: copy.market.sendRemix,
            trendsCaption: copy.market.trendsCaption,
            trendsLabel: copy.market.trendsLabel,
          }}
          tiles={HOME_TREND_WALL}
        />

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
