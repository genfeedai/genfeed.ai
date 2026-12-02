import { getAgentClients } from '@data/agent-clients.data';
import { getAppSignUpUrl, SIGN_UP_LABEL } from '@data/app-links';
import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import type { AgentClientContentProps } from '@props/agent-client.props';
import AgentClientExamples from '@public/agent-clients/agent-client-examples';
import AgentClientInstallAction from '@public/agent-clients/agent-client-install-action';
import AgentClientSetup from '@public/agent-clients/agent-client-setup';
import AgentClientVisual from '@public/agent-clients/agent-client-visual';
import { Button } from '@ui/primitives/button';
import FaqGrid from '@web-components/content/FaqGrid';
import {
  CtaSection,
  NeuralGrid,
  NeuralGridItem,
  WebSection,
} from '@web-components/content/NeuralGrid';
import MarketingEntrance from '@web-components/MarketingEntrance';
import SectionHeader from '@web-components/marketing/SectionHeader';
import PageLayout from '@web-components/PageLayout';
import { getAgentClientsCopy } from '@website-src/i18n/copy/agent-clients';
import {
  DEFAULT_MARKETING_LOCALE,
  type MarketingLocale,
} from '@website-src/i18n/locale-codes';
import { localizeHref } from '@website-src/i18n/marketing-locales';
import Link from 'next/link';

function clientHref(slug: string, locale: MarketingLocale): string {
  return localizeHref(`/${slug}`, locale);
}

export default function AgentClientContent({
  channels,
  client,
  locale = DEFAULT_MARKETING_LOCALE,
}: AgentClientContentProps): React.ReactElement {
  const signUpHref = getAppSignUpUrl();
  const { content } = getAgentClientsCopy(locale);
  const isEnglish = locale === DEFAULT_MARKETING_LOCALE;
  const others = getAgentClients(locale).filter(
    (entry) => entry.slug !== client.slug,
  );

  return (
    <MarketingEntrance hero={false} sections={false}>
      <PageLayout
        compact
        description={client.description}
        heroActions={
          <>
            <AgentClientInstallAction client={client} locale={locale} />
            <Button
              asChild
              size={ButtonSize.PUBLIC}
              variant={ButtonVariant.SECONDARY}
            >
              <a href={signUpHref} rel="noopener noreferrer" target="_blank">
                {isEnglish ? SIGN_UP_LABEL : content.signUp}
              </a>
            </Button>
          </>
        }
        heroDetails={
          <p className="text-sm leading-6 text-foreground/70">
            {content.heroDetails(client.installation.method)}
          </p>
        }
        heroVisual={<AgentClientVisual client={client} locale={locale} />}
        locale={locale}
        title={client.title}
      >
        <AgentClientSetup client={client} locale={locale} />
        <AgentClientExamples client={client} locale={locale} />

        <WebSection className="gsap-section" maxWidth="xl" py="md">
          <SectionHeader
            className="[&_h2]:text-3xl sm:[&_h2]:text-4xl"
            description={client.about}
            title={content.workspaceTitle(client.name)}
          />
          <p className="mb-6 text-center text-sm font-semibold text-foreground/80">
            {content.lead(client.name)}
          </p>
          <NeuralGrid columns={2}>
            {client.capabilities.map((capability) => (
              <NeuralGridItem key={capability} padding="lg">
                <p className="text-base leading-7 text-foreground/80">
                  {capability}
                </p>
              </NeuralGridItem>
            ))}
          </NeuralGrid>
        </WebSection>

        <WebSection
          bg="bordered"
          className="gsap-section"
          maxWidth="xl"
          py="md"
        >
          <SectionHeader
            className="[&_h2]:text-3xl sm:[&_h2]:text-4xl"
            description={content.platformsDescription(client.name)}
            title={content.platformsTitle(client.name)}
          />
          <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
            {channels.map((channel) => (
              <li key={channel.slug}>
                <Link
                  className="flex items-center justify-between rounded-lg border border-foreground/10 px-4 py-3 text-base text-foreground/90 transition-colors hover:bg-foreground/5 hover:text-primary"
                  href={clientHref(`${client.slug}/${channel.slug}`, locale)}
                >
                  {channel.name}
                </Link>
              </li>
            ))}
          </ul>
        </WebSection>

        <WebSection className="gsap-section" maxWidth="xl" py="md">
          <SectionHeader
            className="[&_h2]:text-3xl sm:[&_h2]:text-4xl"
            description={content.othersDescription}
            title={content.othersTitle}
          />
          <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {others.map((entry) => (
              <li key={entry.slug}>
                <Link
                  className="flex items-center justify-between rounded-lg border border-foreground/10 px-4 py-3 text-base text-foreground/90 transition-colors hover:bg-foreground/5 hover:text-primary"
                  href={clientHref(entry.slug, locale)}
                >
                  {entry.name}
                </Link>
              </li>
            ))}
          </ul>
        </WebSection>

        <WebSection className="gsap-section" maxWidth="md" py="md">
          <SectionHeader
            className="[&_h2]:text-3xl sm:[&_h2]:text-4xl"
            title={content.faqTitle(client.name)}
          />
          <FaqGrid items={[...client.faq]} />
        </WebSection>

        <CtaSection
          description={content.ctaDescription}
          title={content.ctaTitle(client.name)}
        >
          <AgentClientInstallAction client={client} locale={locale} />
          <Button
            asChild
            size={ButtonSize.PUBLIC}
            variant={ButtonVariant.SECONDARY}
          >
            <Link href={localizeHref('/pricing', locale)}>
              {content.viewPricing}
            </Link>
          </Button>
        </CtaSection>
      </PageLayout>
    </MarketingEntrance>
  );
}
