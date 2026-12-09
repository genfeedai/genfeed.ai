import PricingStrip from '@ui/marketing/PricingStrip';
import { Heading } from '@ui/typography/heading';
import { getHomeCopy } from '@website-src/i18n/copy/home';
import {
  DEFAULT_MARKETING_LOCALE,
  type MarketingLocale,
} from '@website-src/i18n/locale-codes';

/** The same four columns the pricing page sells, before the questions. */
export default function HomePricing({
  locale = DEFAULT_MARKETING_LOCALE,
}: {
  locale?: MarketingLocale;
}): React.ReactElement {
  const copy = getHomeCopy(locale);

  return (
    <section
      className="gen-section-spacing border-b border-border"
      id="pricing"
    >
      <div className="container mx-auto px-6">
        <Heading as="h2" className="mb-10" data-reveal="up" size="section">
          {copy.pricing.title}
        </Heading>
        <PricingStrip className="mb-0" locale={locale} />
      </div>
    </section>
  );
}
