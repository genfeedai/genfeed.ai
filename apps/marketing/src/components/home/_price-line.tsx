import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import {
  creditPackPrice,
  formatPrice,
  getPlanByTier,
  WEBSITE_CREDIT_PACKS,
} from '@genfeedai/pricing';
import { Button } from '@ui/primitives/button';
import { Text } from '@ui/typography/text';
import { getHomeCopy } from '@website-src/i18n/copy/home';
import {
  DEFAULT_MARKETING_LOCALE,
  type MarketingLocale,
} from '@website-src/i18n/locale-codes';
import { localizeHref } from '@website-src/i18n/marketing-locales';
import Link from 'next/link';

/**
 * The price, one line under the buttons. Both numbers are read from
 * `@genfeedai/pricing`; the launch price is the one the pricing page shows
 * first, and the pricing page spells out how long it lasts.
 */
export default function HomePriceLine({
  className = 'mt-5',
  locale = DEFAULT_MARKETING_LOCALE,
}: {
  className?: string;
  locale?: MarketingLocale;
}): React.ReactElement {
  const { priceLine } = getHomeCopy(locale);
  // The cheapest plan, so the line never says "from" a price above one we sell.
  const planPrice = getPlanByTier('creator').price ?? 0;
  const smallestPack = WEBSITE_CREDIT_PACKS[0];

  return (
    <Text
      as="p"
      className={`${className} text-center text-sm text-foreground/70`}
      data-testid="home-price-line"
      variant="meta"
    >
      {priceLine.text(
        formatPrice(planPrice),
        formatPrice(creditPackPrice(smallestPack)),
      )}{' '}
      <Button
        asChild
        size={ButtonSize.INLINE}
        textTransform="none"
        variant={ButtonVariant.LINK}
        withWrapper={false}
      >
        <Link href={localizeHref('/pricing', locale)}>{priceLine.link}</Link>
      </Button>
    </Text>
  );
}
