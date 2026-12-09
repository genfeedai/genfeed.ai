import {
  type AgentClientChannelPage,
  getAgentClientChannels,
} from '@data/agent-client-channels.data';
import { type AgentClient, agentClients } from '@data/agent-clients.data';
import { isMcpChannelSlug } from '@data/mcp-channels.data';
import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import AgentClientInstallAction from '@public/agent-clients/agent-client-install-action';
import AgentClientSetup from '@public/agent-clients/agent-client-setup';
import AgentClientVisual from '@public/agent-clients/agent-client-visual';
import { Button } from '@ui/primitives/button';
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
import Link from 'next/link';

const LINK_CLASS_NAME =
  'text-sm text-foreground transition-colors hover:text-primary';

export default function AgentClientChannelContent({
  client,
  page,
}: {
  client: AgentClient;
  page: AgentClientChannelPage;
}): React.ReactElement {
  const lowerNoun = page.noun.toLowerCase();
  const otherChannels = getAgentClientChannels().filter(
    (channel) => channel.slug !== page.channelSlug,
  );
  const otherClients = agentClients.filter(
    (entry) => entry.slug !== client.slug,
  );

  return (
    <MarketingEntrance hero={false} sections={false}>
      <PageLayout
        compact
        description={page.description}
        heroActions={
          <>
            <AgentClientInstallAction client={client} />
            <Button
              asChild
              size={ButtonSize.PUBLIC}
              variant={ButtonVariant.SECONDARY}
            >
              <Link href={`/${client.slug}`}>{client.name} setup</Link>
            </Button>
          </>
        }
        heroVisual={
          <AgentClientVisual channelName={page.channelName} client={client} />
        }
        title={page.title}
      >
        <AgentClientSetup client={client} />
        <Text
          as="p"
          className="container mx-auto px-6 pb-6 leading-7"
          size="base"
        >
          Connect your {page.channelName} account in Genfeed once to make it
          available to {client.name}.
        </Text>

        <WebSection
          bg="bordered"
          className="gsap-section"
          maxWidth="xl"
          py="md"
        >
          <SectionHeader
            className="[&_h2]:text-3xl sm:[&_h2]:text-4xl"
            description={`Ask in plain language. Genfeed holds ${lowerNoun} for review before anything goes to ${page.channelName}.`}
            title={`What can you ask ${client.name} to do on ${page.channelName}?`}
          />
          <NeuralGrid columns={3}>
            {page.prompts.map((prompt) => (
              <NeuralGridItem key={prompt} padding="lg">
                <Text as="p" className="leading-7" size="base">
                  “{prompt}”
                </Text>
              </NeuralGridItem>
            ))}
          </NeuralGrid>
        </WebSection>

        <WebSection className="gsap-section" maxWidth="xl" py="md">
          <SectionHeader
            className="[&_h2]:text-3xl sm:[&_h2]:text-4xl"
            description={`Everything ${client.name} can make for ${page.channelName} through Genfeed.`}
            title={`${page.channelName} content Genfeed creates`}
          />
          <NeuralGrid columns={2}>
            {page.features.map((feature) => (
              <NeuralGridItem key={feature} padding="lg">
                <Text as="p" className="leading-7" size="base">
                  {feature}
                </Text>
              </NeuralGridItem>
            ))}
          </NeuralGrid>
          <Text as="p" className="mt-6 text-center" size="sm">
            <Link
              className={LINK_CLASS_NAME}
              href={`/integrations/${page.channelSlug}`}
            >
              More about Genfeed for {page.channelName}
            </Link>
          </Text>
        </WebSection>

        <WebSection
          bg="bordered"
          className="gsap-section"
          maxWidth="xl"
          py="md"
        >
          <SectionHeader
            className="[&_h2]:text-3xl sm:[&_h2]:text-4xl"
            title={`Other channels ${client.name} can post to`}
          />
          <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
            {otherChannels.map((channel) => (
              <li key={channel.slug}>
                <Link
                  className={LINK_CLASS_NAME}
                  href={`/${client.slug}/${channel.slug}`}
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
            title={`Connect ${page.channelName} to other AI agents`}
          />
          {isMcpChannelSlug(page.channelSlug) ? (
            <Text as="p" className="mb-6 text-center" size="sm">
              Setting up an agent that is not listed?{' '}
              <Link
                className="font-semibold text-foreground underline-offset-4 hover:underline"
                href={`/mcp/${page.channelSlug}`}
              >
                Read the {page.channelName} MCP server guide
              </Link>
              .
            </Text>
          ) : null}
          <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
            {otherClients.map((entry) => (
              <li key={entry.slug}>
                <Link
                  className={LINK_CLASS_NAME}
                  href={`/${entry.slug}/${page.channelSlug}`}
                >
                  {entry.name}
                </Link>
              </li>
            ))}
          </ul>
        </WebSection>

        <WebSection
          bg="bordered"
          className="gsap-section"
          maxWidth="md"
          py="md"
        >
          <SectionHeader
            className="[&_h2]:text-3xl sm:[&_h2]:text-4xl"
            title={`${client.name} and ${page.channelName}: frequently asked questions`}
          />
          <FaqGrid items={[...page.faq]} />
        </WebSection>

        <CtaSection
          description={`Start on managed cloud, connect ${page.channelName}, then connect ${client.name} with the steps above.`}
          title={`Post to ${page.channelName} from ${client.name}.`}
        >
          <AgentClientInstallAction client={client} />
          <Button
            asChild
            size={ButtonSize.PUBLIC}
            variant={ButtonVariant.SECONDARY}
          >
            <Link href="/pricing">View pricing</Link>
          </Button>
        </CtaSection>
      </PageLayout>
    </MarketingEntrance>
  );
}
