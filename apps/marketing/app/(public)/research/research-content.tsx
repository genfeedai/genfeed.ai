import { getAppSignUpUrl } from '@data/app-links';
import { getStandaloneRelatedLinks } from '@data/related-links.data';
import { CardPadding } from '@genfeedai/contracts';
import Card from '@ui/card/Card';
import CardIcon from '@ui/card/icon/CardIcon';
import PricingStrip from '@ui/marketing/PricingStrip';
import {
  GridFrame,
  GridFrameCell,
  GridFrameRow,
} from '@ui/primitives/grid-frame';
import { Heading } from '@ui/typography/heading';
import { Text } from '@ui/typography/text';
import AgentFirstActions from '@web-components/buttons/agent-first-actions/AgentFirstActions';
import RelatedLinks from '@web-components/content/RelatedLinks';
import MarketingEntrance from '@web-components/MarketingEntrance';
import EditorialPoster from '@web-components/marketing/EditorialPoster';
import PageLayout from '@web-components/PageLayout';
import {
  Eye,
  Lightbulb,
  Megaphone,
  Search,
  Sparkles,
  TrendingUp,
} from 'lucide-react';
import Image from 'next/image';

const SHOWCASE_IMAGES = [
  {
    alt: 'Trending social content feed',
    src: 'https://images.unsplash.com/photo-1611162617213-7d7a39e9b1d7?w=400&q=80&fit=crop',
  },
  {
    alt: 'Competitor ad creative library',
    src: 'https://images.unsplash.com/photo-1460925895917-afdab827c52f?w=400&q=80&fit=crop',
  },
  {
    alt: 'Trend to brief workflow',
    src: 'https://images.unsplash.com/photo-1551288049-bebda4e38f71?w=400&q=80&fit=crop',
  },
];

const FEATURES = [
  {
    description:
      'See what is trending right now, with the hooks and formats driving engagement.',
    icon: TrendingUp,
    title: 'Trend discovery feed',
  },
  {
    description:
      'Watch competitor social accounts and get notified when their content takes off.',
    icon: Eye,
    title: 'Competitor social tracking',
  },
  {
    description:
      'Browse a searchable library of winning ad creative across platforms and niches.',
    icon: Megaphone,
    title: 'Ad creative library',
  },
];

const STEPS = [
  {
    icon: Search,
    label: 'Discover',
    sublabel: 'Surface trending content and hooks as they emerge',
  },
  {
    icon: Eye,
    label: 'Track',
    sublabel: 'Follow competitor accounts and winning ad creative',
  },
  {
    icon: TrendingUp,
    label: 'Analyze',
    sublabel: 'Understand why a trend or ad is working',
  },
  {
    icon: Lightbulb,
    label: 'Brief',
    sublabel: 'Turn the insight into a ready brief in one click',
  },
];

const HERO_VISUAL = (
  <EditorialPoster
    detail="Trend discovery, competitor tracking, and ad creative research all live inside one research workspace."
    eyebrow="Research canvas"
    footer={<span>Signal turns into a brief in one click</span>}
    items={[
      {
        label: 'Sources',
        value: 'Trending posts, competitor socials, and ad libraries.',
      },
      {
        label: 'Formats',
        value: 'Hooks, creative angles, and full campaign references.',
      },
      {
        label: 'Workflow',
        value: 'Discover -> track -> analyze -> brief.',
      },
      {
        label: 'Outcome',
        value: 'Find what is working now before it fades.',
      },
    ]}
    subtitle="Discovery, tracking, and briefing"
    title="Find what's working now"
  />
);

export default function ResearchContent() {
  const signUpHref = getAppSignUpUrl('?plan=payg');

  return (
    <MarketingEntrance>
      <PageLayout
        heroActions={
          <AgentFirstActions
            signUpHref={signUpHref}
            signUpLabel="Create now"
            trackingName="research_hero_click"
          />
        }
        heroVisual={HERO_VISUAL}
        compact
        title="Research"
        description="Find trends, track competitors, and turn signal into a brief."
      >
        {/* Highlight Card */}
        <section className="gsap-section max-w-4xl mx-auto pb-16 px-6">
          <Card padding={CardPadding.XL}>
            <div className="flex flex-col items-center gap-8 md:flex-row">
              <CardIcon
                tone="neutral"
                size="lg"
                isBordered
                icon={<Sparkles className="size-5 text-foreground" />}
              />
              <div className="flex w-full min-w-0 flex-col gap-3">
                <Heading as="h3" size="2xl">
                  Every signal, one workspace
                </Heading>
                <Text as="p" color="muted">
                  Track trending content, competitor social accounts, and
                  winning ad creative from a single interface. Turn any
                  discovery into a ready brief without switching tabs.
                </Text>
              </div>
            </div>
          </Card>
        </section>

        {/* Trend Showcase */}
        <section className="max-w-4xl mx-auto pb-16 px-6">
          <div className="grid grid-cols-3 gap-1.5">
            {SHOWCASE_IMAGES.map((img) => (
              <div
                key={img.alt}
                className="relative aspect-[9/16] overflow-hidden rounded-md outline-media"
              >
                <Image
                  src={img.src}
                  alt={img.alt}
                  fill
                  sizes="(max-width: 768px) 33vw, 25vw"
                  className="object-cover"
                />
                <div className="absolute inset-0 bg-gradient-to-t from-black/60 via-transparent to-transparent" />
              </div>
            ))}
          </div>
        </section>

        {/* Features Grid */}
        <section className="gsap-section max-w-6xl mx-auto pb-16 px-6">
          <Heading as="h3" className="mb-8 text-center" size="2xl">
            Everything You Need to Discover
          </Heading>
          <GridFrame>
            <GridFrameRow className="gsap-grid" columns={3}>
              {FEATURES.map((feature) => {
                const Icon = feature.icon;
                return (
                  <GridFrameCell
                    as="article"
                    className="gsap-card flex flex-col items-center text-center"
                    key={feature.title}
                    padding="lg"
                  >
                    <CardIcon
                      className="mb-4"
                      tone="neutral"
                      size="lg"
                      isBordered
                      icon={<Icon className="size-5 text-foreground" />}
                    />
                    <Heading as="h4" className="mb-2" size="lg">
                      {feature.title}
                    </Heading>
                    <Text as="p" color="muted" size="sm">
                      {feature.description}
                    </Text>
                  </GridFrameCell>
                );
              })}
            </GridFrameRow>
          </GridFrame>
        </section>

        {/* How It Works */}
        <section className="gsap-section max-w-4xl mx-auto pb-16 px-6">
          <Heading as="h3" className="mb-12 text-center" size="2xl">
            How it works
          </Heading>
          <GridFrame>
            <GridFrameRow as="ol" className="grid-cols-2" columns={4}>
              {STEPS.map((step) => {
                const Icon = step.icon;
                return (
                  <GridFrameCell
                    as="li"
                    className="flex flex-col items-center gap-3 text-center"
                    key={step.label}
                  >
                    <CardIcon
                      tone="neutral"
                      size="lg"
                      isBordered
                      icon={<Icon className="size-5 text-foreground" />}
                    />
                    <Text as="p" size="lg" weight="semibold">
                      {step.label}
                    </Text>
                  </GridFrameCell>
                );
              })}
            </GridFrameRow>
          </GridFrame>
        </section>

        {/* Pricing CTA */}
        <section className="max-w-4xl mx-auto pb-16 px-6">
          <GridFrame>
            <GridFrameRow>
              <GridFrameCell className="flex flex-col items-center gap-6 text-center sm:p-12">
                <CardIcon
                  tone="neutral"
                  size="lg"
                  isBordered
                  icon={<Sparkles className="size-5 text-foreground" />}
                />
                <Heading as="h3" size="2xl">
                  Start discovering today
                </Heading>
                <PricingStrip />
                <div className="flex flex-row flex-wrap items-center justify-center gap-4">
                  <AgentFirstActions
                    signUpHref={signUpHref}
                    signUpLabel="Create now"
                    trackingName="research_cta_click"
                  />
                </div>
              </GridFrameCell>
            </GridFrameRow>
          </GridFrame>
        </section>
        <RelatedLinks
          links={getStandaloneRelatedLinks('/research')}
          title="Keep exploring"
        />
      </PageLayout>
    </MarketingEntrance>
  );
}
