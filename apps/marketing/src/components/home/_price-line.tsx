import {
  FIRST_PAYMENT_CREDITS,
  FIRST_PAYMENT_PRICE,
} from '@data/first-payment';
import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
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
 * What the first payment buys, one line under the button. Both numbers are
 * read from `@genfeedai/pricing`. Plans are not mentioned here: the link goes
 * to the pricing page for anyone who wants them.
 */
export default function HomePriceLine({
  className = 'mt-5',
  locale = DEFAULT_MARKETING_LOCALE,
}: {
  className?: string;
  locale?: MarketingLocale;
}): React.ReactElement {
  const { priceLine } = getHomeCopy(locale);
  return (
    <Text
      as="p"
      className={`${className} text-center text-sm text-foreground/70`}
      data-testid="home-price-line"
      variant="meta"
    >
      {priceLine.text(FIRST_PAYMENT_PRICE, FIRST_PAYMENT_CREDITS)}{' '}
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
