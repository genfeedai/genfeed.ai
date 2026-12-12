import { agentClients, GENFEED_MCP_DOCS_URL } from '@data/agent-clients.data';
import { getAppSignUpUrl } from '@data/app-links';
import { MCP_CONFIG_SNIPPET } from '@data/developers.data';
import { getIntegrationBySlug } from '@data/integrations.data';
import {
  MCP_CHANNEL_SLUGS,
  MCP_CLAUDE_CODE_COMMAND,
} from '@data/mcp-channels.data';
import {
  MCP_SCHEDULE_DESCRIPTION,
  MCP_SCHEDULE_FAQ,
  MCP_SCHEDULE_H1,
  MCP_SCHEDULE_LIMITS,
  MCP_SCHEDULE_PROMPTS,
  MCP_SCHEDULE_STEPS,
} from '@data/mcp-schedule.data';
import { ButtonSize, ButtonVariant, CardPadding } from '@genfeedai/contracts';
import CommandBlock from '@public/agent-clients/agent-client-command-block';
import Card from '@ui/card/Card';
import { Heading } from '@ui/typography/heading';
import { Text } from '@ui/typography/text';
import ButtonTracked from '@web-components/buttons/tracked/ButtonTracked';
import FaqGrid from '@web-components/content/FaqGrid';
import MarketingEntrance from '@web-components/MarketingEntrance';
import PageLayout from '@web-components/PageLayout';
import { ArrowRight, X } from 'lucide-react';
import Link from 'next/link';

const SECTION = 'gsap-section mx-auto max-w-6xl px-6 pb-16';
const LINK = 'font-semibold text-foreground underline-offset-4 hover:underline';

export default function McpScheduleContent(): React.ReactElement {
  return (
    <MarketingEntrance>
      <PageLayout
        compact
        description={MCP_SCHEDULE_DESCRIPTION}
        heroActions={
          <>
            <ButtonTracked
              asChild
              size={ButtonSize.PUBLIC}
              trackingData={{ action: 'start' }}
              trackingName="mcp_schedule_hero_click"
            >
              <Link
                href={getAppSignUpUrl()}
                rel="noopener noreferrer"
                target="_blank"
              >
                Start creating
                <ArrowRight className="size-4" />
              </Link>
            </ButtonTracked>
            <ButtonTracked
              asChild
              size={ButtonSize.PUBLIC}
              trackingData={{ action: 'docs' }}
              trackingName="mcp_schedule_hero_click"
              variant={ButtonVariant.SECONDARY}
            >
              <a
                href={GENFEED_MCP_DOCS_URL}
                rel="noopener noreferrer"
                target="_blank"
              >
                MCP docs
              </a>
            </ButtonTracked>
          </>
        }
        heroVisual={
          <div className="flex flex-col gap-3">
            <CommandBlock
              label="Add to any MCP client"
              value={MCP_CONFIG_SNIPPET}
            />
            <CommandBlock label="Claude Code" value={MCP_CLAUDE_CODE_COMMAND} />
          </div>
        }
        title={MCP_SCHEDULE_H1}
      >
        <section className={SECTION}>
          <Heading as="h2" className="mb-2" size="2xl">
            How an agent schedules a post
          </Heading>
          <Text as="p" className="mb-8 max-w-3xl" color="muted">
            One server, four steps. The agent does the work and you decide what
            goes out.
          </Text>
          <ol className="grid grid-cols-1 gap-4 md:grid-cols-2">
            {MCP_SCHEDULE_STEPS.map((step, index) => (
              <li key={step.title}>
                <Card className="h-full" padding={CardPadding.LG}>
                  <Text as="p" variant="eyebrow" color="gray-800">
                    Step {index + 1}
                  </Text>
                  <Heading as="h3" className="mt-2 mb-2" size="md">
                    {step.title}
                  </Heading>
                  <Text as="p" color="muted" size="sm">
                    {step.detail}
                  </Text>
                  <Text as="p" className="mt-3" variant="meta">
                    Tool: {step.tool}
                  </Text>
                </Card>
              </li>
            ))}
          </ol>
        </section>

        <section className={SECTION}>
          <Heading as="h2" className="mb-2" size="2xl">
            What to ask your agent
          </Heading>
          <div className="mt-6 grid grid-cols-1 gap-4 md:grid-cols-2">
            {MCP_SCHEDULE_PROMPTS.map((prompt) => (
              <Card key={prompt} padding={CardPadding.LG}>
                <Text as="p" size="base">
                  &ldquo;{prompt}&rdquo;
                </Text>
              </Card>
            ))}
          </div>
        </section>

        <section className={SECTION}>
          <Heading as="h2" className="mb-2" size="2xl">
            Channels your agent can schedule to
          </Heading>
          <Text as="p" className="mb-6 max-w-3xl" color="muted">
            Each channel page states what the agent can do there and the limits
            that channel sets.
          </Text>
          <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            {MCP_CHANNEL_SLUGS.map((slug) => (
              <li key={slug}>
                <Link className={LINK} href={`/mcp/${slug}`}>
                  {getIntegrationBySlug(slug)?.name ?? slug} MCP server
                </Link>
              </li>
            ))}
          </ul>
        </section>

        <section className={SECTION}>
          <Heading as="h2" className="mb-2" size="2xl">
            Works in every MCP client
          </Heading>
          <Text as="p" className="mb-6 max-w-3xl" color="muted">
            The same server URL works everywhere. Each page has the setup steps
            for that client.
          </Text>
          <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
            {agentClients.map((client) => (
              <li key={client.slug}>
                <Link className={LINK} href={`/${client.slug}`}>
                  {client.name}
                </Link>
              </li>
            ))}
          </ul>
        </section>

        <section className={SECTION}>
          <Heading as="h2" className="mb-6" size="2xl">
            Limits, stated plainly
          </Heading>
          <Card padding={CardPadding.LG}>
            <ul className="flex flex-col gap-3">
              {MCP_SCHEDULE_LIMITS.map((item) => (
                <li className="flex gap-3 text-sm text-foreground" key={item}>
                  <X
                    aria-hidden
                    className="mt-0.5 size-4 shrink-0 text-muted-foreground"
                  />
                  {item}
                </li>
              ))}
            </ul>
          </Card>
        </section>

        <section className="gsap-section mx-auto max-w-4xl px-6 pb-16">
          <Heading as="h2" className="mb-8 text-center" size="2xl">
            Scheduling with MCP: frequently asked questions
          </Heading>
          <FaqGrid items={[...MCP_SCHEDULE_FAQ]} />
        </section>

        <section className={SECTION}>
          <Heading as="h2" className="mb-4" size="2xl">
            Keep reading
          </Heading>
          <ul className="flex flex-wrap gap-x-6 gap-y-2">
            <li>
              <Link className={LINK} href="/vs/postiz-alternative">
                Postiz alternative
              </Link>
            </li>
            <li>
              <Link className={LINK} href="/developers">
                Developer hub
              </Link>
            </li>
            <li>
              <Link className={LINK} href="/calendar">
                Content calendar
              </Link>
            </li>
            <li>
              <Link className={LINK} href="/mcp">
                MCP server overview
              </Link>
            </li>
          </ul>
        </section>
      </PageLayout>
    </MarketingEntrance>
  );
}
