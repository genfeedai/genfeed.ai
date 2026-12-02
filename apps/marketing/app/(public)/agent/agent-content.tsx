import { AGENT_PROMPTS } from '@data/agent-prompts.data';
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
        <section className="gsap-section max-w-6xl mx-auto pb-20 px-6">
          <Heading
            as="h2"
            className="text-2xl font-semibold mb-2 text-foreground"
          >
            {copy.prompts.heading}
          </Heading>
          <Text as="p" className="text-foreground/70 mb-8">
            {copy.prompts.subheading}
          </Text>
          <div className="gsap-grid grid grid-cols-1 gap-1.5 md:grid-cols-2">
            {AGENT_PROMPTS.map((prompt, index) => {
              const text = home.asks.prompts[index] ?? prompt;

              return (
                <Link
                  className="flex flex-col gap-3 rounded-card border border-foreground/10 bg-foreground/5 p-6 transition-colors hover:border-foreground/20 hover:bg-foreground/10"
                  href={localizeHref(prompt.href, locale)}
                  key={prompt.href}
                >
                  <Heading as="h3" className="font-semibold text-foreground">
                    &ldquo;{text.ask}&rdquo;
                  </Heading>
                  <Text className="text-sm text-foreground/70">
                    {text.result}
                  </Text>
                  <Text className="mt-auto text-sm font-semibold text-foreground/50">
                    {text.hrefLabel}
                  </Text>
                </Link>
              );
            })}
          </div>
        </section>

        <section className="gsap-section max-w-4xl mx-auto pb-16 px-6">
          <Heading as="h2" className="text-2xl font-semibold text-center mb-8">
            {copy.capabilities.heading}
          </Heading>
          <div className="grid grid-cols-2 md:grid-cols-3 gap-1.5">
            {copy.capabilities.items.map((capability) => (
              <div
                key={capability}
                className="gen-contact-sheet flex items-center justify-center rounded-card p-6 bg-foreground/5"
              >
                <Text className="text-center text-sm font-semibold tracking-[-0.01em] text-foreground/70">
                  {capability}
                </Text>
              </div>
            ))}
          </div>
          <Text as="p" className="mt-4 text-center text-sm text-foreground/60">
            {copy.capabilities.note}
          </Text>
        </section>

        {/* Ways to connect an agent to Genfeed. */}
        <section className="gsap-section max-w-6xl mx-auto border-t border-foreground/10 pb-10 px-6 pt-16">
          <Heading
            as="h2"
            className="text-2xl font-semibold mb-2 text-foreground"
          >
            {copy.connect.heading}
          </Heading>
          <Text as="p" className="text-foreground/70">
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

        <section className="gsap-section max-w-6xl mx-auto pb-16 px-6">
          <div className="gsap-grid grid grid-cols-1 gap-1.5 md:grid-cols-3">
            {copy.surfaces.map((surface, index) => {
              const Icon = SURFACE_ICONS[index];
              return (
                <div
                  key={surface.title}
                  className="gsap-card gen-card-spotlight p-8"
                >
                  <div className="mb-4 flex">
                    <div className="size-12 flex items-center justify-center rounded-md border border-[var(--gen-accent-border)] bg-[var(--gen-accent-bg)]">
                      <Icon className="size-6 text-[color:hsl(var(--gen-accent))]" />
                    </div>
                  </div>
                  <Heading
                    as="h3"
                    className="font-semibold mb-2 text-foreground"
                  >
                    {surface.title}
                  </Heading>
                  <Text className="text-sm text-foreground/70">
                    {surface.description}
                  </Text>
                </div>
              );
            })}
          </div>
        </section>

        <section className="gsap-section max-w-4xl mx-auto pb-16 px-6">
          <Heading
            as="h2"
            className="text-2xl font-semibold mb-2 text-foreground"
          >
            {copy.cli.heading}
          </Heading>
          <Text as="p" className="text-foreground/70 mb-8">
            {copy.cli.subheading}
          </Text>
          <div className="space-y-0">
            {copy.cli.steps.map((step, index) => (
              <div key={step.label}>
                <div className="flex flex-col gap-3 py-6">
                  <Text className="text-lg font-semibold text-foreground">
                    {step.label}
                  </Text>
                  <pre className="overflow-x-auto rounded-sm border gen-border bg-card p-4 text-sm text-foreground">
                    {CLI_COMMANDS[index]}
                  </pre>
                  <Text className="text-sm text-foreground/70">
                    {step.sublabel}
                  </Text>
                </div>
                {index < copy.cli.steps.length - 1 && (
                  <div className="gen-divider-accent" />
                )}
              </div>
            ))}
          </div>
        </section>

        <section className="gsap-section max-w-4xl mx-auto pb-16 px-6">
          <div className="gen-card-spotlight p-8">
            <div className="flex flex-col items-center gap-8 md:flex-row">
              <div className="flex-shrink-0">
                <div className="flex size-20 items-center justify-center rounded-md bg-card shadow-border">
                  <Blocks className="size-10 text-foreground" />
                </div>
              </div>
              <div className="flex w-full min-w-0 flex-col gap-3">
                <Heading
                  as="h2"
                  className="text-2xl font-semibold text-foreground"
                >
                  {copy.skills.heading}
                </Heading>
                <Text as="p" className="text-foreground/70">
                  {copy.skills.before}{' '}
                  <span className="text-foreground">SKILL.md</span>{' '}
                  {copy.skills.after}
                </Text>
                <pre className="overflow-x-auto rounded-sm border gen-border bg-card p-4 text-sm text-foreground">
                  bunx skills add genfeedai/skills
                </pre>
              </div>
            </div>
          </div>
        </section>

        <section className="max-w-4xl mx-auto pb-16 px-6">
          <div className="gen-card-spotlight p-6 sm:p-12 text-center">
            <div className="flex justify-center mb-4">
              <Terminal className="size-8 text-foreground" />
            </div>
            <Heading
              as="h2"
              className="text-2xl font-semibold mb-2 text-foreground"
            >
              {copy.cta.heading}
            </Heading>
            <Text as="p" className="text-foreground/70 mb-6 max-w-lg mx-auto">
              {copy.cta.body}
            </Text>
            <div className="flex flex-row items-center flex-wrap gap-4 justify-center">
              <AgentFirstActions
                {...actionLabels}
                trackingName="agent_cta_click"
              />
            </div>
            <Text as="p" className="mt-6 text-sm text-foreground/70">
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
          </div>
        </section>
      </PageLayout>
    </MarketingEntrance>
  );
}
