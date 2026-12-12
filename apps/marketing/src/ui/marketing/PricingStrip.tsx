import { ButtonVariant } from '@genfeedai/contracts';
import { cn } from '@helpers/formatting/cn/cn.util';
import type { PricingStripProps } from '@props/website/pricing-strip.props';
import { Badge } from '@ui/primitives/badge';
import { Button } from '@ui/primitives/button';
import {
  GridFrame,
  GridFrameCell,
  GridFrameRow,
} from '@ui/primitives/grid-frame';
import { Text } from '@ui/typography/text';
import { getHomeCopy } from '@website-src/i18n/copy/home';
import {
  getPricingCopy,
  getPricingTokens,
} from '@website-src/i18n/copy/pricing';
import { DEFAULT_MARKETING_LOCALE } from '@website-src/i18n/locale-codes';
import { localizeHref } from '@website-src/i18n/marketing-locales';
import Link from 'next/link';

export default function PricingStrip({
  className,
  locale = DEFAULT_MARKETING_LOCALE,
}: PricingStripProps) {
  const { subtitles, viewAll } = getHomeCopy(locale).pricing;
  const { doneWithYou, plans } = getPricingCopy(locale);
  const tokens = getPricingTokens(locale);
  const monthly = (price: number) => `${tokens.usd(price)}${plans.perMonth}`;
  const offers = [
    {
      tier: 'payg',
      label: plans.paygName,
      price: `${plans.from} ${tokens.usd(tokens.paygMinPurchase)}`,
    },
    {
      tier: 'creator',
      label: tokens.creatorName,
      price: monthly(tokens.creatorPrice),
    },
    {
      tier: 'pro',
      label: tokens.proName,
      price: monthly(tokens.launch?.launchPrice ?? tokens.proPrice),
    },
    {
      tier: 'scale',
      label: tokens.scaleName,
      price: monthly(tokens.scalePrice),
    },
    {
      tier: 'enterprise',
      label: doneWithYou.name,
      price: `${plans.from} ${monthly(tokens.doneWithYouMonthlyPrice)}`,
    },
  ] as const;

  return (
    <GridFrame className={cn('mb-12', className)}>
      <GridFrameRow className="lg:grid-cols-5" columns={4}>
        {offers.map(({ tier, label, price }) => {
          const isFeatured = tier === 'pro';
          const subtitle = subtitles[tier];

          return (
            <GridFrameCell
              className={cn(
                'px-6 py-5 text-center',
                tier === 'enterprise' &&
                  'col-span-2 sm:col-span-2 lg:col-span-1',
                isFeatured && 'bg-card',
              )}
              isInteractive
              key={tier}
              padding="none"
            >
              {/* The featured column wears its own audience label as an inverse
                  chip: no extra "Popular" copy to translate. */}
              <div className="mb-2 flex h-5 items-center justify-center">
                {isFeatured ? (
                  <Badge shape="pill" variant="inverse">
                    {subtitle}
                  </Badge>
                ) : (
                  <Text variant="eyebrow" color="gray-800">
                    {subtitle}
                  </Text>
                )}
              </div>

              <Text
                as="div"
                className="text-2xl tabular-nums"
                weight="semibold"
              >
                {price}
              </Text>

              <Text as="div" className="mt-1" variant="meta">
                {label}
              </Text>
              {isFeatured && plans.launchTerm ? (
                <Text as="div" className="mt-1" variant="meta">
                  {plans.launchTerm}
                </Text>
              ) : null}
            </GridFrameCell>
          );
        })}
      </GridFrameRow>

      <GridFrameRow>
        <GridFrameCell className="py-3 text-center" padding="none">
          <Button
            asChild
            textTransform="uppercase"
            variant={ButtonVariant.LINK}
            withWrapper={false}
          >
            <Link href={localizeHref('/pricing', locale)}>{viewAll}</Link>
          </Button>
        </GridFrameCell>
      </GridFrameRow>
    </GridFrame>
  );
}
