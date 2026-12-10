import {
  AGENT_CLIENT_FAMILIES,
  getAgentClient,
} from '@data/agent-clients.data';
import { GridFrame } from '@ui/primitives/grid-frame';
import { Heading } from '@ui/typography/heading';
import { Text } from '@ui/typography/text';
import { getHomeCopy } from '@website-src/i18n/copy/home';
import {
  DEFAULT_MARKETING_LOCALE,
  type MarketingLocale,
} from '@website-src/i18n/locale-codes';
import { localizeHref } from '@website-src/i18n/marketing-locales';
import HomeAgentsGrid from './_agents-grid';

/**
 * Where the work starts: the agent the visitor already has open.
 *
 * Each family links to its own install page, so the homepage never repeats
 * install steps that differ per client. The list is derived from the same
 * families the connect dialog uses, so the two cannot drift apart.
 */
export default function HomeAgents({
  locale = DEFAULT_MARKETING_LOCALE,
}: {
  locale?: MarketingLocale;
}): React.ReactElement {
  const copy = getHomeCopy(locale);

  return (
    <section id="agents" className="gen-section-spacing border-b border-border">
      <div className="container mx-auto px-6">
        <div className="flex max-w-3xl flex-col gap-4" data-reveal="up">
          <Heading as="h2" id="home-agents-heading" size="section">
            {copy.agents.title}
          </Heading>
          <Text className="max-w-2xl" variant="lede">
            {copy.agents.body}
          </Text>
        </div>

        <GridFrame className="mt-10">
          <HomeAgentsGrid
            connected={copy.how.connectMock.connected}
            items={AGENT_CLIENT_FAMILIES.map((family) => ({
              description:
                copy.agentFamilies[family.name] ?? family.description,
              href: localizeHref(`/${family.slugs[0]}`, locale),
              logo: getAgentClient(family.slugs[0]).logo,
              name: family.name,
            }))}
          />
        </GridFrame>
      </div>
    </section>
  );
}
