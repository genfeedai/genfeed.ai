import {
  getAppSignUpUrl,
  SIGN_UP_LABEL,
  SIGN_UP_OFFER,
  STARTER_PRICE,
} from '@data/app-links';
import type { ModelPrices } from '@data/model-prices';
import { getStandaloneRelatedLinks } from '@data/related-links.data';
import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { formatPrice, PLAN_COPY, TEAM_SEAT_LIMIT } from '@genfeedai/pricing';
import { metadata } from '@helpers/media/metadata/metadata.helper';
import { EnvironmentService } from '@services/core/environment.service';
import { Button } from '@ui/primitives/button';
import {
  DefinitionDetail,
  DefinitionList,
  DefinitionTerm,
} from '@ui/primitives/definition-list';
import { MetaLine } from '@ui/typography/meta-line';
import { Text } from '@ui/typography/text';
import FaqGrid from '@web-components/content/FaqGrid';
import {
  CtaSection,
  NeuralGrid,
  NeuralGridItem,
  WebSection,
} from '@web-components/content/NeuralGrid';
import RelatedLinks from '@web-components/content/RelatedLinks';
import { serviceOffering } from '@web-components/landing/service-offering.data';
import MarketingEntrance from '@web-components/MarketingEntrance';
import SectionHeader from '@web-components/marketing/SectionHeader';
import PageLayout from '@web-components/PageLayout';
import Link from 'next/link';
import type { ComponentProps } from 'react';

const FOUNDER = {
  github: 'https://github.com/VincentShipsIt',
  linkedin: 'https://www.linkedin.com/in/vincentshipsit',
  name: 'Vincent Tellier',
  x: 'https://x.com/VincentShipsIt',
} as const;

const CONTACT_EMAIL = 'hello@genfeed.ai';
const FOUNDED_YEAR = '2026';

const LINK_CLASS =
  'text-foreground underline underline-offset-4 hover:text-foreground';

function ExternalLink(props: ComponentProps<'a'>) {
  return (
    <a
      {...props}
      target="_blank"
      rel="noopener noreferrer"
      className={LINK_CLASS}
    />
  );
}

function InternalLink(props: ComponentProps<typeof Link>) {
  return <Link {...props} className={LINK_CLASS} />;
}

const SERVICES = [
  {
    description:
      'Connect Claude, ChatGPT, Codex, Cursor or any MCP client and brief Genfeed from where you already work. Every plan includes API access at the same credit price.',
    title: 'Use it from your agent',
  },
  {
    description:
      'Generate video, images, voiceovers, and articles from one brief. Pick a model or let the Genfeed router choose one for the format, and every job shows its credit price before it runs.',
    title: 'Create',
  },
  {
    description:
      'Schedule and publish to YouTube, TikTok, Instagram, X, LinkedIn, and more from the same workspace. Brands and connected channels are unlimited on every plan.',
    title: 'Publish',
  },
  {
    description:
      'Workflows and agents turn recurring content into a pipeline: a trigger, generation steps, review, and publishing. A daily posting cadence keeps running without doing each post by hand.',
    title: 'Automate',
  },
  {
    description:
      'Analytics show how each post performs across your channels. You can start the next brief from a post that worked.',
    title: 'Measure',
  },
] as const;

const getDifferentiators = ({ image1kTo2k }: ModelPrices) =>
  [
    {
      body: (
        <>
          The whole codebase, billing included, is public on{' '}
          <ExternalLink href={EnvironmentService.github.core}>
            GitHub
          </ExternalLink>{' '}
          under AGPL-3.0, and you can self-host it with Docker. Buffer, Jasper,
          and Runway are closed-source services you can only rent.
        </>
      ),
      title: 'Open source, including billing',
    },
    {
      body: (
        <>
          <InternalLink href="/vs/buffer">Buffer</InternalLink> schedules posts
          but does not generate video, images, or voice.{' '}
          <InternalLink href="/vs/runway">Runway</InternalLink> is built around
          generating video. Genfeed creates and publishes in one workspace.
        </>
      ),
      title: 'Creation and publishing in one tool',
    },
    {
      body: (
        <>
          Every plan includes unlimited brands and connected channels.{' '}
          {PLAN_COPY.team.name} includes {TEAM_SEAT_LIMIT} seats and{' '}
          {PLAN_COPY.scale.name} has no seat limit. Buffer charges per connected
          channel, so its cost grows with every account you add.
        </>
      ),
      title: 'No per-channel or per-seat fees',
    },
    {
      body: (
        <>
          At the {PLAN_COPY.payg.name} rate one credit is one cent.{' '}
          {image1kTo2k
            ? `A FLUX.3 image costs ${image1kTo2k.minCredits} credits at 1K. Video, voice and articles`
            : 'Images, video, voice and articles'}{' '}
          are priced by model and length, at the provider’s price plus a fixed
          margin, and you see the price before you generate.
        </>
      ),
      title: 'Published prices per output',
    },
    {
      body: (
        <>
          Set up your brand free, then start with {STARTER_PRICE}.{' '}
          {PLAN_COPY.payg.name} tops up from $10 and you pay only for what you
          generate. Subscriptions are month to month, and{' '}
          {PLAN_COPY.scale.nameWithPrice} includes{' '}
          {PLAN_COPY.scale.includedCredits} at a{' '}
          {PLAN_COPY.scale.creditRateAdvantage} better rate.
        </>
      ),
      title: 'No subscription required',
    },
  ] as const;

const AUDIENCES = [
  'Developer-founders and 1–10 person product teams who ship often but have no one on marketing.',
  'Solo creators and AI-influencer operators who post daily across several platforms.',
  `Marketing agencies producing content for several client brands, with a separate organization per client on ${PLAN_COPY.scale.name}.`,
  'Teams that need to run their content tooling on their own infrastructure.',
] as const;

const HOW_IT_WORKS = [
  {
    description: `Sign up, connect your channels, and set up a brand with its voice and visuals. No sales call is needed; ${PLAN_COPY.enterprise.name} rollouts start with a demo.`,
    title: 'Onboarding',
  },
  {
    description:
      'The founder. Support email, GitHub issues, and DMs reach Vincent directly, not a ticket queue.',
    title: 'Who you work with',
  },
  {
    description: `Priority support on ${PLAN_COPY.scale.name}, and a dedicated Slack channel on ${PLAN_COPY.enterprise.name}. Self-hosted users get community support on GitHub and Discord.`,
    title: 'Support channels',
  },
] as const;

const KEY_FACTS = [
  { label: 'Company name', value: 'Genfeed' },
  {
    label: 'Type',
    value:
      'Open-source AI content platform, available as managed cloud SaaS or self-hosted',
  },
  { label: 'Founded', value: FOUNDED_YEAR },
  {
    label: 'Founder',
    value: <ExternalLink href={FOUNDER.x}>{FOUNDER.name}</ExternalLink>,
  },
  { label: 'Headquarters', value: 'Fully remote' },
  {
    label: 'Website',
    value: <ExternalLink href="https://genfeed.ai">genfeed.ai</ExternalLink>,
  },
  {
    label: 'Core offering',
    value:
      'AI generation of video, images, voice, and articles, plus multi-platform publishing, workflows, and analytics',
  },
  {
    label: 'Pricing',
    value: `${PLAN_COPY.payg.nameWithPrice}, ${PLAN_COPY.creator.nameWithPrice}, ${PLAN_COPY.pro.nameWithPrice}, ${PLAN_COPY.team.nameWithPrice}, ${PLAN_COPY.scale.nameWithPrice}, ${serviceOffering.name} (from ${formatPrice(serviceOffering.startingMonthlyPrice)}/month). Credits cost $0.01 each on ${PLAN_COPY.payg.name} and less on ${PLAN_COPY.scale.name}.`,
  },
  {
    label: 'Contract terms',
    value: `Month to month. ${PLAN_COPY.payg.name} has no subscription.`,
  },
  {
    label: 'License',
    value: (
      <ExternalLink href={EnvironmentService.github.core}>
        AGPL-3.0
      </ExternalLink>
    ),
  },
  {
    label: 'Products',
    value: 'Studio, Publishing, Workflows, Agents, Analytics, API, MCP server',
  },
  {
    label: 'Communication',
    value: (
      <>
        <a href={`mailto:${CONTACT_EMAIL}`} className={LINK_CLASS}>
          {CONTACT_EMAIL}
        </a>
        , GitHub issues, Discord, and Slack on {PLAN_COPY.enterprise.name}
      </>
    ),
  },
  {
    label: 'Competitors',
    value: (
      <>
        Buffer, Jasper, Runway, Opus Clip, Canva (
        <InternalLink href="/vs">see comparisons</InternalLink>)
      </>
    ),
  },
  {
    label: 'Social',
    value: (
      <>
        <ExternalLink href={EnvironmentService.social.twitter}>X</ExternalLink>,{' '}
        <ExternalLink href={EnvironmentService.social.linkedin}>
          LinkedIn
        </ExternalLink>
        ,{' '}
        <ExternalLink href={EnvironmentService.github.org}>GitHub</ExternalLink>
        ,{' '}
        <ExternalLink href={EnvironmentService.social.youtube}>
          YouTube
        </ExternalLink>
        ,{' '}
        <ExternalLink href={EnvironmentService.social.instagram}>
          Instagram
        </ExternalLink>
        ,{' '}
        <ExternalLink href={EnvironmentService.social.tiktok}>
          TikTok
        </ExternalLink>
      </>
    ),
  },
] as const;

const SERVICE_PRICE = `${serviceOffering.name} is from ${formatPrice(serviceOffering.startingMonthlyPrice)}/month`;

const FAQ_ITEMS = [
  {
    answer: `Genfeed is founded and run by ${FOUNDER.name} as a solo founder. The company started in ${FOUNDED_YEAR} and works fully remote.`,
    question: 'Who is behind Genfeed?',
  },
  {
    answer:
      'Yes. The full repository, billing included, is licensed AGPL-3.0 on GitHub. You can self-host it with Docker or use the managed cloud at genfeed.ai.',
    question: 'Is Genfeed really open source?',
  },
  {
    answer: `There is no free tier on the cloud: setting up your brand is free, then you start with ${STARTER_PRICE}. ${PLAN_COPY.payg.name} is pay per output, at one cent per credit. ${PLAN_COPY.creator.name} is ${PLAN_COPY.creator.monthlyPrice}, ${PLAN_COPY.pro.name} is ${PLAN_COPY.pro.monthlyPrice}, ${PLAN_COPY.team.name} is ${PLAN_COPY.team.monthlyPrice}, ${PLAN_COPY.scale.name} is ${PLAN_COPY.scale.monthlyPrice}, and ${SERVICE_PRICE}.`,
    question: 'How much does Genfeed cost?',
  },
  {
    answer:
      'Genfeed does not train models on your content, and claims no ownership of what you generate. Your rights to an output also depend on the terms of the AI provider that made it. Prompts and media are sent to the AI providers that run each job and are processed under their terms.',
    question: 'Does Genfeed train AI on my content?',
  },
  {
    answer: `Email ${CONTACT_EMAIL} or message @VincentShipsIt on X. Both reach the founder directly.`,
    question: 'How do I reach the founder?',
  },
] as const;

export default function AboutContent({ prices }: { prices: ModelPrices }) {
  const signUpHref = getAppSignUpUrl('?plan=payg');

  return (
    <MarketingEntrance hero={false} sections={false}>
      <PageLayout
        compact
        title="About Genfeed"
        description={metadata.description}
      >
        <WebSection maxWidth="xl" className="gsap-section">
          <SectionHeader
            title="What Genfeed does"
            description="Use it from your agent. It makes the content, gets it out, and shows you what worked."
            className="[&_h2]:text-4xl sm:[&_h2]:text-5xl"
          />

          <NeuralGrid columns={3} className="gsap-grid">
            {SERVICES.map((item) => (
              <NeuralGridItem
                key={item.title}
                title={item.title}
                description={item.description}
                className="gsap-card"
                padding="lg"
              />
            ))}
          </NeuralGrid>
        </WebSection>

        <WebSection bg="bordered" maxWidth="xl" className="gsap-section">
          <SectionHeader
            title="What makes Genfeed different"
            className="[&_h2]:text-4xl sm:[&_h2]:text-5xl"
          />

          <NeuralGrid columns={2}>
            {getDifferentiators(prices).map((item) => (
              <NeuralGridItem key={item.title} title={item.title} padding="lg">
                <Text
                  as="p"
                  className="leading-relaxed"
                  color="muted"
                  size="sm"
                >
                  {item.body}
                </Text>
              </NeuralGridItem>
            ))}
          </NeuralGrid>
        </WebSection>

        <WebSection maxWidth="md" className="gsap-section">
          <SectionHeader
            title="Who uses Genfeed"
            className="[&_h2]:text-4xl sm:[&_h2]:text-5xl"
          />

          <ul className="space-y-3">
            {AUDIENCES.map((item) => (
              <li
                key={item}
                className="border-b border-border pb-3 text-muted-foreground last:border-b-0 last:pb-0"
              >
                {item}
              </li>
            ))}
          </ul>
        </WebSection>

        <WebSection bg="bordered" maxWidth="lg" className="gsap-section">
          <SectionHeader
            title="The team behind Genfeed"
            className="[&_h2]:text-4xl sm:[&_h2]:text-5xl"
          />

          <NeuralGrid columns={2}>
            <NeuralGridItem title={`${FOUNDER.name}, founder`} padding="lg">
              <Text as="p" className="leading-relaxed" color="muted" size="sm">
                Genfeed is a one-person company. {FOUNDER.name} founded it in{' '}
                {FOUNDED_YEAR} and builds it remotely and in public, working
                with AI agents across code and content.
              </Text>
              <MetaLine
                as="p"
                className="mt-4"
                size="sm"
                items={[
                  <ExternalLink href={FOUNDER.x} key="x">
                    X
                  </ExternalLink>,
                  <ExternalLink href={FOUNDER.linkedin} key="linkedin">
                    LinkedIn
                  </ExternalLink>,
                  <ExternalLink href={FOUNDER.github} key="github">
                    GitHub
                  </ExternalLink>,
                ]}
              />
            </NeuralGridItem>

            <NeuralGridItem title="Why Genfeed exists" padding="lg">
              <Text as="p" className="leading-relaxed" color="muted" size="sm">
                Genfeed started from a builder&apos;s problem: shipping products
                nobody sees, because every hour spent making content is an hour
                taken from the product. Genfeed is used to market Genfeed,
                starting with the founder&apos;s own posts.
              </Text>
            </NeuralGridItem>
          </NeuralGrid>
        </WebSection>

        <WebSection maxWidth="xl" className="gsap-section">
          <SectionHeader
            title="How Genfeed works"
            className="[&_h2]:text-4xl sm:[&_h2]:text-5xl"
          />

          <NeuralGrid columns={4}>
            {HOW_IT_WORKS.map((item) => (
              <NeuralGridItem
                key={item.title}
                title={item.title}
                description={item.description}
                padding="lg"
              />
            ))}
          </NeuralGrid>
        </WebSection>

        <WebSection bg="bordered" maxWidth="md" className="gsap-section">
          <SectionHeader
            title="Key facts"
            className="[&_h2]:text-4xl sm:[&_h2]:text-5xl"
          />

          <DefinitionList className="space-y-0 divide-y divide-border border-y border-border">
            {KEY_FACTS.map((fact) => (
              <div
                key={fact.label}
                className="grid gap-1 py-4 sm:grid-cols-[12rem_1fr] sm:gap-6"
              >
                <DefinitionTerm className="font-semibold text-foreground">
                  {fact.label}
                </DefinitionTerm>
                <DefinitionDetail className="leading-relaxed text-muted-foreground">
                  {fact.value}
                </DefinitionDetail>
              </div>
            ))}
          </DefinitionList>
        </WebSection>

        <WebSection maxWidth="md" className="gsap-section">
          <SectionHeader
            title="Frequently asked questions"
            className="[&_h2]:text-4xl sm:[&_h2]:text-5xl"
          />

          <FaqGrid items={[...FAQ_ITEMS]} />
        </WebSection>

        <CtaSection
          bg="subtle"
          title="Start creating on Genfeed"
          description={`${SIGN_UP_OFFER} ${PLAN_COPY.payg.name} credits start at $10.`}
        >
          <Button size={ButtonSize.PUBLIC} asChild>
            <a href={signUpHref} target="_blank" rel="noopener noreferrer">
              {SIGN_UP_LABEL}
            </a>
          </Button>
          <Button
            variant={ButtonVariant.SECONDARY}
            size={ButtonSize.PUBLIC}
            asChild
          >
            <Link href="/pricing">See pricing</Link>
          </Button>
        </CtaSection>
        <RelatedLinks
          links={getStandaloneRelatedLinks('/about')}
          title="Keep exploring"
        />
      </PageLayout>
    </MarketingEntrance>
  );
}
