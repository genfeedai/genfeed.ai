import { AGENT_PROMPTS } from '@data/agent-prompts.data';
import { CardGap, CardPadding } from '@genfeedai/contracts';
import Card from '@ui/card/Card';
import CardIcon from '@ui/card/icon/CardIcon';
import {
  GridFrame,
  GridFrameCell,
  GridFrameRow,
} from '@ui/primitives/grid-frame';
import { Heading } from '@ui/typography/heading';
import { Text } from '@ui/typography/text';
import AgentFirstActions from '@web-components/buttons/agent-first-actions/AgentFirstActions';
import MarketingEntrance from '@web-components/MarketingEntrance';
import EditorialPoster from '@web-components/marketing/EditorialPoster';
import PageLayout from '@web-components/PageLayout';
import { getAgentCopy } from '@website-src/i18n/copy/agent';
import { getHomeCopy } from '@website-src/i18n/copy/home';
import {
  DEFAULT_MARKETING_LOCALE,
  type MarketingLocale,
} from '@website-src/i18n/locale-codes';
import { localizeHref } from '@website-src/i18n/locale-pages';
import { Blocks, BookOpen, Plug, Terminal } from 'lucide-react';
import Link from 'next/link';

const DOCS_URL = 'https://docs.genfeed.ai';
const SKILLS_DOCS_URL = 'https://docs.genfeed.ai/skills';

const SURFACE_ICONS = [Plug, Terminal, Blocks] as const;

const CLI_COMMANDS = [
  'bun add -g @genfeedai/cli',
  'genfeed login',
  'genfeed chat',
] as const;

export default function AgentContent({
  locale = DEFAULT_MARKETING_LOCALE,
}: {
  locale?: MarketingLocale;
}) {
  const copy = getAgentCopy(locale);
  const home = getHomeCopy(locale);
  const actionLabels =
    locale === DEFAULT_MARKETING_LOCALE
      ? {}
      : {
          connectAgentLabel: home.hero.connectAgent,
          signUpLabel: home.hero.signUp,
        };
  const poster = copy.hero.poster;

  return (
    <MarketingEntrance>
      <PageLayout
        compact
        locale={locale}
        description={copy.hero.description}
        heroActions={
          <AgentFirstActions
            {...actionLabels}
            trackingName="agent_hero_click"
          />
        }
        heroVisual={
          <EditorialPoster
            detail={poster.detail}
            eyebrow={poster.eyebrow}
            footer={<span>{poster.footer}</span>}
            items={poster.items.map((item) => ({ ...item }))}
            subtitle={poster.subtitle}
            title={poster.title}
          />
        }
        title={copy.hero.title}
      >
        {/* Lead with what Genfeed’s own agent does with a brief. */}
        <section className="gsap-section mx-auto max-w-6xl px-6 pb-20">
          <div className="mb-8 flex max-w-2xl flex-col gap-3">
            <Heading as="h2" size="2xl">
              {copy.prompts.heading}
            </Heading>
            <Text as="p" color="muted">
              {copy.prompts.subheading}
            </Text>
          </div>
          <div className="gsap-grid grid grid-cols-1 gap-4 md:grid-cols-2">
            {AGENT_PROMPTS.map((prompt, index) => {
              const text = home.asks.prompts[index] ?? prompt;

              return (
                <Link
                  className="group flex rounded-card"
                  href={localizeHref(prompt.href, locale)}
                  key={prompt.href}
                >
                  <Card
                    bodyClassName="flex-1"
                    className="w-full"
                    gap={CardGap.SM}
                    isInteractive
                    padding={CardPadding.XL}
                  >
                    <Heading as="h3" size="md">
                      &ldquo;{text.ask}&rdquo;
                    </Heading>
                    <Text as="p" color="muted" size="sm">
                      {text.result}
                    </Text>
                    <Text
                      as="p"
                      className="mt-auto"
                      size="sm"
                      weight="semibold"
                    >
                      {text.hrefLabel}
                    </Text>
                  </Card>
                </Link>
              );
            })}
          </div>
        </section>

        <section className="gsap-section mx-auto max-w-4xl px-6 pb-16">
          <Heading as="h2" className="mb-8 text-center" size="2xl">
            {copy.capabilities.heading}
          </Heading>
          <GridFrame>
            <GridFrameRow as="ul" className="grid-cols-2" columns={3}>
              {copy.capabilities.items.map((capability) => (
                <GridFrameCell
                  as="li"
                  className="flex items-center justify-center text-center"
                  key={capability}
                >
                  <Text size="sm" weight="semibold">
                    {capability}
                  </Text>
                </GridFrameCell>
              ))}
            </GridFrameRow>
          </GridFrame>
          <Text as="p" className="mt-4 text-center" variant="meta">
            {copy.capabilities.note}
          </Text>
        </section>

        {/* Ways to connect an agent to Genfeed. */}
        <section className="gsap-section mx-auto max-w-6xl border-t border-border px-6 pt-16 pb-10">
          <Heading as="h2" className="mb-2" size="2xl">
            {copy.connect.heading}
          </Heading>
          <Text as="p" color="muted">
            {copy.connect.before}{' '}
            <Link className="link" href={localizeHref('/developers', locale)}>
              {copy.connect.developerHub}
            </Link>{' '}
            {copy.connect.between}{' '}
            <a
              className="link"
              href={DOCS_URL}
              rel="noopener noreferrer"
              target="_blank"
            >
              {copy.connect.docs}
            </a>
            {copy.connect.after}
          </Text>
          <div className="mt-6 flex flex-wrap gap-4">
            <AgentFirstActions
              {...actionLabels}
              trackingName="agent_integrations_click"
            />
          </div>
        </section>

        <section className="gsap-section mx-auto max-w-6xl px-6 pb-16">
          <GridFrame>
            <GridFrameRow className="gsap-grid" columns={3}>
              {copy.surfaces.map((surface, index) => {
                const Icon = SURFACE_ICONS[index];
                return (
                  <GridFrameCell
                    as="article"
                    className="gsap-card flex flex-col gap-2"
                    key={surface.title}
                    padding="lg"
                  >
                    <CardIcon
                      className="mb-2"
                      tone="neutral"
                      size="lg"
                      isBordered
                      icon={<Icon className="size-5 text-foreground" />}
                    />
                    <Heading as="h3" size="md">
                      {surface.title}
                    </Heading>
                    <Text as="p" color="muted" size="sm">
                      {surface.description}
                    </Text>
                  </GridFrameCell>
                );
              })}
            </GridFrameRow>
          </GridFrame>
        </section>

        <section className="gsap-section mx-auto max-w-4xl px-6 pb-16">
          <Heading as="h2" className="mb-2" size="2xl">
            {copy.cli.heading}
          </Heading>
          <Text as="p" className="mb-8" color="muted">
            {copy.cli.subheading}
          </Text>
          <ol className="divide-y divide-border">
            {copy.cli.steps.map((step, index) => (
              <li className="flex flex-col gap-3 py-6" key={step.label}>
                <Text as="p" size="lg" weight="semibold">
                  {step.label}
                </Text>
                <pre className="overflow-x-auto rounded-md border border-border bg-tertiary p-4 font-mono text-sm text-foreground">
                  {CLI_COMMANDS[index]}
                </pre>
                <Text as="p" color="muted" size="sm">
                  {step.sublabel}
                </Text>
              </li>
            ))}
          </ol>
        </section>

        <section className="gsap-section mx-auto max-w-4xl px-6 pb-16">
          <Card padding={CardPadding.XL}>
            <div className="flex flex-col items-center gap-8 md:flex-row">
              <CardIcon
                tone="neutral"
                size="2xl"
                isBordered
                icon={<Blocks className="size-5 text-foreground" />}
              />
              <div className="flex w-full min-w-0 flex-col gap-3">
                <Heading as="h2" size="2xl">
                  {copy.skills.heading}
                </Heading>
                <Text as="p" color="muted">
                  {copy.skills.before}{' '}
                  <span className="font-mono text-foreground">SKILL.md</span>{' '}
                  {copy.skills.after}
                </Text>
                <pre className="overflow-x-auto rounded-md border border-border bg-tertiary p-4 font-mono text-sm text-foreground">
                  bunx skills add genfeedai/skills
                </pre>
              </div>
            </div>
          </Card>
        </section>

        <section className="mx-auto max-w-4xl px-6 pb-16">
          <GridFrame>
            <GridFrameRow>
              <GridFrameCell className="flex flex-col items-center gap-6 text-center sm:p-12">
                <Terminal className="size-5 text-foreground" />
                <div className="flex flex-col gap-2">
                  <Heading as="h2" size="2xl">
                    {copy.cta.heading}
                  </Heading>
                  <Text as="p" className="mx-auto max-w-lg" color="muted">
                    {copy.cta.body}
                  </Text>
                </div>
                <div className="flex flex-row flex-wrap items-center justify-center gap-4">
                  <AgentFirstActions
                    {...actionLabels}
                    trackingName="agent_cta_click"
                  />
                </div>
                <Text as="p" color="muted" size="sm">
                  <a
                    className="underline underline-offset-4 hover:text-foreground"
                    href={SKILLS_DOCS_URL}
                    rel="noopener noreferrer"
                    target="_blank"
                  >
                    <BookOpen className="mr-2 inline size-4" />
                    {copy.cta.browseSkills}
                  </a>
                </Text>
              </GridFrameCell>
            </GridFrameRow>
          </GridFrame>
        </section>
      </PageLayout>
    </MarketingEntrance>
  );
}
