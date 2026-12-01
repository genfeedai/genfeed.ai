import { Heading } from '@ui/typography/heading';
import AgentFirstActions from '@web-components/buttons/agent-first-actions/AgentFirstActions';
import HomePriceLine from '@web-components/home/_price-line';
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
    <section className="gen-section-spacing-lg relative overflow-hidden">
      <div className="container mx-auto px-6 relative z-10">
        <div
          className="mx-auto flex max-w-3xl flex-col items-center gap-6 text-center"
          data-reveal="up"
        >
          <Heading
            as="h2"
            className="text-5xl font-semibold leading-none tracking-[-0.02em] sm:text-6xl"
          >
            {copy.cta.title}
          </Heading>

          <div className="flex flex-row items-center flex-wrap justify-center gap-3">
            <AgentFirstActions
              connectAgentLabel={copy.hero.connectAgent}
              signUpLabel={copy.hero.signUp}
              trackingName="home_cta_click"
            />
          </div>
          <HomePriceLine className="" locale={locale} />
        </div>
      </div>
    </section>
  );
}
