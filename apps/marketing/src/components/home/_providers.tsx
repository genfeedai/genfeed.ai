import {
  AGENT_CLIENT_FAMILIES,
  getAgentClient,
} from '@data/agent-clients.data';
import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { getProviderBrands } from '@genfeedai/helpers';
import { getModelBrandIcon } from '@genfeedai/helpers/ui/icons/model-brand-icon';
import { Avatar } from '@ui/primitives/avatar';
import { GridFrame } from '@ui/primitives/grid-frame';
import {
  Schematic,
  SchematicConnector,
  SchematicNode,
} from '@ui/primitives/schematic';
import { Heading } from '@ui/typography/heading';
import { Text } from '@ui/typography/text';
import ButtonTracked from '@web-components/buttons/tracked/ButtonTracked';
import AgentClientLogo from '@web-components/content/AgentClientLogo';
import { getHomeCopy } from '@website-src/i18n/copy/home';
import {
  DEFAULT_MARKETING_LOCALE,
  type MarketingLocale,
} from '@website-src/i18n/locale-codes';
import { localizeHref } from '@website-src/i18n/marketing-locales';
import Link from 'next/link';

const FEATURED_PROVIDER_COUNT = 5;

/** The agents a brief arrives from, drawn on the input side of the router. */
const INPUT_FAMILIES = AGENT_CLIENT_FAMILIES.slice(0, 3);

/** Wires the router to both sides: across on desktop, down on mobile. */
function RouterWire(): React.ReactElement {
  return (
    <>
      <SchematicConnector className="hidden w-10 min-w-0 lg:block" isActive />
      <SchematicConnector
        className="h-8 min-h-0 lg:hidden"
        isActive
        orientation="vertical"
      />
    </>
  );
}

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
      className="gen-section-spacing border-b border-border"
      id="providers"
    >
      <div className="container mx-auto px-6">
        <div
          className="flex flex-col gap-8 lg:flex-row lg:items-end lg:justify-between"
          data-reveal="up"
        >
          <div className="flex max-w-3xl flex-col gap-4">
            <Heading as="h2" id="home-providers-heading" size="section">
              {copy.providers.title}
            </Heading>
            <Text className="max-w-2xl" variant="lede">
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

        <GridFrame className="mt-10" data-reveal="up">
          <Schematic
            className="grid grid-cols-1 items-center gap-6 lg:grid-cols-[minmax(0,1fr)_auto_minmax(0,1.4fr)] lg:gap-0"
            padding="lg"
          >
            {/* Decorative: the agents a brief comes from. */}
            <div aria-hidden="true" className="flex flex-col gap-2">
              {INPUT_FAMILIES.map((family) => (
                <SchematicNode
                  className="flex items-center gap-3"
                  key={family.name}
                >
                  <AgentClientLogo
                    className="size-5"
                    client={getAgentClient(family.slugs[0])}
                  />
                  <Text size="sm">{family.name}</Text>
                </SchematicNode>
              ))}
            </div>

            <div className="flex flex-col items-center lg:flex-row">
              <RouterWire />
              <SchematicNode className="px-5 py-4" isActive>
                <Text className="whitespace-nowrap" size="sm" weight="semibold">
                  Genfeed Router
                </Text>
              </SchematicNode>
              <RouterWire />
            </div>

            <ul
              aria-labelledby="home-providers-heading"
              className="flex flex-col gap-2"
            >
              {featuredBrands.map((brand) => {
                const Icon = getModelBrandIcon(brand.iconKey);

                return (
                  <SchematicNode
                    as="li"
                    className="flex items-center gap-3"
                    key={brand.slug}
                  >
                    {Icon ? (
                      <Icon aria-hidden className="size-5 shrink-0" />
                    ) : (
                      <Avatar
                        aria-hidden
                        name={brand.label}
                        shape="square"
                        size="sm"
                      />
                    )}
                    <Text size="sm" weight="semibold">
                      {brand.label}
                    </Text>
                  </SchematicNode>
                );
              })}
            </ul>
          </Schematic>
        </GridFrame>
      </div>
    </section>
  );
}
