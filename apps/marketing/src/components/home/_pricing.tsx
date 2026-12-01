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
      id="pricing"
      className="gen-section-spacing border-b border-foreground/5"
    >
      <div className="container mx-auto px-6">
        <Heading
          as="h2"
          className="mb-10 text-4xl font-semibold leading-tight tracking-[-0.02em] sm:text-5xl"
          data-reveal="up"
        >
          {copy.pricing.title}
        </Heading>
        <PricingStrip className="mb-0" locale={locale} />
      </div>
    </section>
  );
}
