import {
  AGENT_CLIENT_FAMILIES,
  getAgentClient,
} from '@data/agent-clients.data';
import {
  GridFrame,
  GridFrameCell,
  GridFrameRow,
} from '@ui/primitives/grid-frame';
import { Heading } from '@ui/typography/heading';
import { Text } from '@ui/typography/text';
import AgentClientLogo from '@web-components/content/AgentClientLogo';
import { getHomeCopy } from '@website-src/i18n/copy/home';
import {
  DEFAULT_MARKETING_LOCALE,
  type MarketingLocale,
} from '@website-src/i18n/locale-codes';
import { localizeHref } from '@website-src/i18n/marketing-locales';
import Link from 'next/link';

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
          <Text className="max-w-2xl" color="muted" size="sm">
            {copy.agents.appOnlyNote}
          </Text>
        </div>

        <GridFrame className="mt-10">
          <GridFrameRow
            aria-labelledby="home-agents-heading"
            as="ul"
            columns={4}
          >
            {AGENT_CLIENT_FAMILIES.map((family) => (
              // The link's ::after covers the cell, so the whole cell is the
              // tap target while the link's name stays the client's name.
              <GridFrameCell
                as="li"
                className="relative flex items-center gap-4"
                data-reveal="up"
                isInteractive
                key={family.name}
              >
                <AgentClientLogo client={getAgentClient(family.slugs[0])} />
                <div className="flex min-w-0 flex-col gap-1">
                  <Link
                    className="text-sm font-semibold text-foreground after:absolute after:inset-0"
                    href={localizeHref(`/${family.slugs[0]}`, locale)}
                  >
                    {family.name}
                  </Link>
                  <Text color="muted" size="sm">
                    {copy.agentFamilies[family.name] ?? family.description}
                  </Text>
                </div>
              </GridFrameCell>
            ))}
          </GridFrameRow>
        </GridFrame>
      </div>
    </section>
  );
}
