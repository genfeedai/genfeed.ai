import { FIRST_PAYMENT_PRICE } from '@data/first-payment';
import {
  GridFrame,
  GridFrameCell,
  GridFrameRow,
} from '@ui/primitives/grid-frame';
import { Heading } from '@ui/typography/heading';
import HomePriceLine from '@web-components/home/_price-line';
import HomeStartAction from '@web-components/home/_start-action';
import { getHomeCopy } from '@website-src/i18n/copy/home';
import {
  DEFAULT_MARKETING_LOCALE,
  type MarketingLocale,
} from '@website-src/i18n/locale-codes';

export default function HomeCTA({
  locale = DEFAULT_MARKETING_LOCALE,
}: {
  locale?: MarketingLocale;
}): React.ReactElement {
  const copy = getHomeCopy(locale);

  return (
    <section className="gen-section-spacing-lg">
      <div className="container mx-auto px-6">
        <GridFrame data-reveal="up">
          <GridFrameRow>
            <GridFrameCell
              className="flex flex-col items-center gap-6 py-16 text-center sm:py-20"
              padding="lg"
            >
              <Heading as="h2" className="max-w-3xl" size="section">
                {copy.cta.title}
              </Heading>

              <div className="flex flex-row flex-wrap items-center justify-center gap-3">
                <HomeStartAction
                  label={copy.hero.start(FIRST_PAYMENT_PRICE)}
                  trackingName="home_cta_click"
                />
              </div>
              <HomePriceLine locale={locale} />
            </GridFrameCell>
          </GridFrameRow>
        </GridFrame>
      </div>
    </section>
  );
}
