import { getAgentClients } from '@data/agent-clients.data';
import { getAppSignUpUrl, SIGN_UP_LABEL } from '@data/app-links';
import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import type { AgentClientContentProps } from '@props/agent-client.props';
import AgentClientExamples from '@public/agent-clients/agent-client-examples';
import AgentClientInstallAction from '@public/agent-clients/agent-client-install-action';
import AgentClientSetup from '@public/agent-clients/agent-client-setup';
import AgentClientVisual from '@public/agent-clients/agent-client-visual';
import { Button } from '@ui/primitives/button';
import {
  GridFrame,
  GridFrameCell,
  GridFrameRow,
} from '@ui/primitives/grid-frame';
import { Text } from '@ui/typography/text';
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
          <Text as="p" className="leading-6" color="muted" size="sm">
            {content.heroDetails(client.installation.method)}
          </Text>
        }
        heroVisual={<AgentClientVisual client={client} locale={locale} />}
        locale={locale}
        title={client.title}
      >
        <AgentClientSetup client={client} locale={locale} />
        <AgentClientExamples client={client} locale={locale} />

        <WebSection className="gsap-section" maxWidth="xl" py="md">
          <SectionHeader
            description={client.about}
            title={content.workspaceTitle(client.name)}
          />
          <Text as="p" className="mb-6 text-center" size="sm" weight="semibold">
            {content.lead(client.name)}
          </Text>
          <NeuralGrid columns={2}>
            {client.capabilities.map((capability) => (
              <NeuralGridItem key={capability} padding="lg">
                <Text as="p" className="leading-7" size="base">
                  {capability}
                </Text>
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
            description={content.platformsDescription(client.name)}
            title={content.platformsTitle(client.name)}
          />
          <GridFrame>
            <GridFrameRow as="ul" className="grid-cols-2" columns={4}>
              {channels.map((channel) => (
                <GridFrameCell
                  as="li"
                  isInteractive
                  key={channel.slug}
                  padding="none"
                >
                  <Link
                    className="flex items-center justify-between px-4 py-3 text-base text-foreground"
                    href={clientHref(`${client.slug}/${channel.slug}`, locale)}
                  >
                    {channel.name}
                  </Link>
                </GridFrameCell>
              ))}
            </GridFrameRow>
          </GridFrame>
        </WebSection>

        <WebSection className="gsap-section" maxWidth="xl" py="md">
          <SectionHeader
            description={content.othersDescription}
            title={content.othersTitle}
          />
          <GridFrame>
            <GridFrameRow as="ul" columns={2}>
              {others.map((entry) => (
                <GridFrameCell
                  as="li"
                  isInteractive
                  key={entry.slug}
                  padding="none"
                >
                  <Link
                    className="flex items-center justify-between px-4 py-3 text-base text-foreground"
                    href={clientHref(entry.slug, locale)}
                  >
                    {entry.name}
                  </Link>
                </GridFrameCell>
              ))}
            </GridFrameRow>
          </GridFrame>
        </WebSection>

        <WebSection className="gsap-section" maxWidth="md" py="md">
          <SectionHeader title={content.faqTitle(client.name)} />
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
