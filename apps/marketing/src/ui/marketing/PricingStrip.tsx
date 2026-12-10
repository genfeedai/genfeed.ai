import { ButtonVariant } from '@genfeedai/contracts';
import type { PlanTier } from '@genfeedai/pricing';
import {
  formatPlanPriceLabel,
  formatPrice,
  getPlanLabel,
} from '@genfeedai/pricing';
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
import { serviceOffering } from '@web-components/landing/service-offering.data';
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

/**
 * Plan names and prices come from @genfeedai/pricing. Only the marketing
 * framing (audience label, price suffix, which column is featured) lives here.
 */
const FEATURED_TIER: PlanTier = 'pro';

const PILLAR_TIERS = ['payg', 'creator', 'pro', 'scale', 'enterprise'] as const;

/**
 * The last column is the done-with-you service, named and priced as the
 * pricing page names and prices it, not as the Enterprise plan.
 */
function getColumnCopy(
  tier: (typeof PILLAR_TIERS)[number],
  locale: MarketingLocale,
): { label: string; price: string; subtitle: string } {
  const { subtitles } = getHomeCopy(locale).pricing;
  const subtitle = subtitles[tier];

  if (locale === DEFAULT_MARKETING_LOCALE) {
    return tier === 'enterprise'
      ? {
          label: serviceOffering.name,
          price: `From ${formatPrice(serviceOffering.startingMonthlyPrice)}/mo`,
          subtitle,
        }
      : {
          label: getPlanLabel(tier),
          price: formatPlanPriceLabel(tier),
          subtitle,
        };
  }

  const { plans, doneWithYou } = getPricingCopy(locale);
  const tokens = getPricingTokens(locale);
  const price = {
    creator: `${tokens.usd(tokens.creatorPrice)}${plans.perMonth}`,
    enterprise: `${plans.from} ${tokens.usd(tokens.doneWithYouMonthlyPrice)}${plans.perMonth}`,
    payg: `${plans.from} ${tokens.usd(tokens.paygMinPurchase)}`,
    pro: `${tokens.usd(tokens.proPrice)}${plans.perMonth}`,
    scale: `${tokens.usd(tokens.scalePrice)}${plans.perMonth}`,
  }[tier];
  const label = {
    creator: tokens.creatorName,
    enterprise: doneWithYou.name,
    payg: plans.paygName,
    pro: tokens.proName,
    scale: tokens.scaleName,
  }[tier];

  return { label, price, subtitle };
}

export default function PricingStrip({
  className,
  locale = DEFAULT_MARKETING_LOCALE,
}: PricingStripProps) {
  const { viewAll } = getHomeCopy(locale).pricing;

  return (
    <GridFrame className={cn('mb-12', className)}>
      <GridFrameRow className="lg:grid-cols-5" columns={4}>
        {PILLAR_TIERS.map((tier) => {
          const isFeatured = tier === FEATURED_TIER;
          const { label, price, subtitle } = getColumnCopy(tier, locale);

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
                  <Text variant="eyebrow">{subtitle}</Text>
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
