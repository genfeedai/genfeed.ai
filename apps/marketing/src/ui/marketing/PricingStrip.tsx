import type { PlanTier } from '@genfeedai/pricing';
import {
  formatPlanPriceLabel,
  formatPrice,
  getPlanLabel,
} from '@genfeedai/pricing';
import { cn } from '@helpers/formatting/cn/cn.util';
import type { PricingStripProps } from '@props/website/pricing-strip.props';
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

const PILLAR_TIERS = ['payg', 'pro', 'scale', 'enterprise'] as const;

/**
 * The fourth column is the done-with-you service, named and priced as the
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
    enterprise: `${plans.from} ${tokens.usd(tokens.doneWithYouMonthlyPrice)}${plans.perMonth}`,
    payg: `${plans.from} ${tokens.usd(tokens.paygMinPurchase)}`,
    pro: `${tokens.usd(tokens.proPrice)}${plans.perMonth}`,
    scale: `${tokens.usd(tokens.scalePrice)}${plans.perMonth}`,
  }[tier];
  const label = {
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
    <div className={cn('mb-12 border border-foreground/5', className)}>
      <div className="grid grid-cols-1 gap-px md:grid-cols-4">
        {PILLAR_TIERS.map((tier) => {
          const isFeatured = tier === FEATURED_TIER;
          const { label, price, subtitle } = getColumnCopy(tier, locale);

          return (
            <div
              key={tier}
              className={cn(
                'px-6 py-5 text-center',
                isFeatured && 'bg-[var(--gen-accent-bg)]',
              )}
            >
              <div className="mb-2 flex items-center justify-center gap-2 text-2xs font-semibold uppercase tracking-label text-foreground/50">
                {subtitle}
              </div>

              <div className="text-2xl font-semibold text-foreground">
                {price}
              </div>

              <div className="mt-1 text-xs text-foreground/60">{label}</div>
            </div>
          );
        })}
      </div>

      <div className="border-t border-foreground/5 py-3 text-center">
        <Link
          href={localizeHref('/pricing', locale)}
          className="inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-label text-foreground/60 transition-colors hover:text-foreground/80"
        >
          {viewAll}
        </Link>
      </div>
    </div>
  );
}
