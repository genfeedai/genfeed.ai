import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { getProviderBrands } from '@genfeedai/helpers';
import { getModelBrandIcon } from '@genfeedai/helpers/ui/icons/model-brand-icon';
import { Avatar } from '@ui/primitives/avatar';
import { Heading } from '@ui/typography/heading';
import { Text } from '@ui/typography/text';
import ButtonTracked from '@web-components/buttons/tracked/ButtonTracked';
import { getHomeCopy } from '@website-src/i18n/copy/home';
import {
  DEFAULT_MARKETING_LOCALE,
  type MarketingLocale,
} from '@website-src/i18n/locale-codes';
import { localizeHref } from '@website-src/i18n/marketing-locales';
import Link from 'next/link';

const FEATURED_PROVIDER_COUNT = 5;

/**
 * The homepage teaser for the model catalog.
 *
 * The full, grouped list lives at `/models`. This section only states the
 * value and names the providers with the most models, derived from the same
 * catalog (`MODEL_KEYS`) so counts and names can never drift from it.
 */
export default function HomeProviders({
  locale = DEFAULT_MARKETING_LOCALE,
}: {
  locale?: MarketingLocale;
}): React.ReactElement {
  const copy = getHomeCopy(locale);
  const brands = getProviderBrands();
  const modelCount = brands.reduce(
    (total, brand) => total + brand.modelCount,
    0,
  );
  const featuredBrands = brands.slice(0, FEATURED_PROVIDER_COUNT);

  return (
    <section
      id="providers"
      className="gen-section-spacing border-b border-foreground/5"
    >
      <div className="container mx-auto px-6">
        <div
          className="flex flex-col gap-8 lg:flex-row lg:items-end lg:justify-between"
          data-reveal="up"
        >
          <div className="flex max-w-3xl flex-col gap-4">
            <Heading
              id="home-providers-heading"
              as="h2"
              className="text-4xl font-semibold leading-tight tracking-[-0.02em] sm:text-5xl"
            >
              {copy.providers.title}
            </Heading>
            <Text className="max-w-2xl text-base leading-7 gen-text-muted">
              {copy.providers.body(modelCount, brands.length)}
            </Text>
          </div>

          <ButtonTracked
            asChild
            size={ButtonSize.PUBLIC}
            trackingData={{ action: 'see_all_models' }}
            trackingName="home_providers_click"
            variant={ButtonVariant.SECONDARY}
          >
            <Link href={localizeHref('/models', locale)}>
              {copy.providers.cta}
            </Link>
          </ButtonTracked>
        </div>

        <ul
          aria-labelledby="home-providers-heading"
          className="mt-10 flex flex-wrap items-center gap-x-10 gap-y-4 border-t border-foreground/5 pt-8"
        >
          {featuredBrands.map((brand) => {
            const Icon = getModelBrandIcon(brand.iconKey);

            return (
              <li
                key={brand.slug}
                className="flex items-center gap-3"
                data-reveal="up"
              >
                {Icon ? (
                  <Icon aria-hidden className="size-6 shrink-0" />
                ) : (
                  <Avatar
                    aria-hidden
                    name={brand.label}
                    shape="square"
                    size="sm"
                  />
                )}
                <Text className="text-base font-semibold text-foreground">
                  {brand.label}
                </Text>
              </li>
            );
          })}
        </ul>
      </div>
    </section>
  );
}
