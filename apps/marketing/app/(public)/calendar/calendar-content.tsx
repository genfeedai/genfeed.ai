import { getAppSignUpUrl } from '@data/app-links';
import { getStandaloneRelatedLinks } from '@data/related-links.data';
import { CardPadding } from '@genfeedai/contracts';
import { cdnAsset } from '@helpers/media/cdn/cdn.helper';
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
import PageLayout from '@web-components/PageLayout';
import AppProductScreenshot from '@web-components/products/AppProductScreenshot';
import {
  Calendar,
  CircleCheck,
  Clock,
  List,
  RefreshCw,
  Sparkles,
} from 'lucide-react';
import Link from 'next/link';

const FEATURES = [
  {
    description:
      'Drag and drop drafts onto any day, across every connected channel, from one shared calendar.',
    icon: Calendar,
    title: 'Visual calendar view',
  },
  {
    description:
      'Schedule a week or a quarter of posts at once instead of queuing each platform one by one.',
    icon: Clock,
    title: 'Schedule every channel',
  },
  {
    description:
      'Spot gaps and cadence at a glance, then auto-schedule new drafts straight from workflows.',
    icon: RefreshCw,
    title: 'Cadence & auto-schedule',
  },
];

const STEPS = [
  {
    icon: List,
    label: 'Plan',
    sublabel: 'Lay out drafts across the calendar by channel',
  },
  {
    icon: Clock,
    label: 'Schedule',
    sublabel: 'Drag posts into place and set send times',
  },
  {
    icon: CircleCheck,
    label: 'Approve',
    sublabel: 'Review and sign off before anything goes out',
  },
  {
    icon: Sparkles,
    label: 'Publish',
    sublabel: 'Send approved posts out to your connected channels',
  },
];

const HERO_VISUAL = (
  <AppProductScreenshot
    alt="The Genfeed publishing calendar with drafts, approvals and scheduled posts."
    isPriority
    isWide
    src={cdnAsset('/assets/site/products/publishing.webp')}
  />
);

export default function CalendarContent() {
  const signUpHref = getAppSignUpUrl('?plan=payg');

  return (
    <MarketingEntrance>
      <PageLayout
        heroActions={
          <AgentFirstActions
            signUpHref={signUpHref}
            signUpLabel="Create now"
            trackingName="calendar_hero_click"
          />
        }
        heroVisual={HERO_VISUAL}
        isHeroVisualStacked
        compact
        title="Calendar"
        description="Plan and schedule your content, across every channel."
      >
        {/* Highlight Card */}
        <section className="gsap-section max-w-4xl mx-auto pb-16 px-6">
          <Card padding={CardPadding.XL}>
            <div className="flex flex-col items-center gap-8 md:flex-row">
              <CardIcon
                tone="neutral"
                size="lg"
                isBordered
                icon={<Calendar className="size-5 text-foreground" />}
              />
              <div className="flex w-full min-w-0 flex-col gap-3">
                <Heading as="h3" size="2xl">
                  One calendar, every channel
                </Heading>
                <Text as="p" color="muted">
                  Plan drafts, schedule posts, and route approvals from a single
                  visual calendar. See exactly what is going out, on which
                  channel, and when, before it ever publishes.
                </Text>
              </div>
            </div>
          </Card>
        </section>

        {/* Features Grid */}
        <section className="gsap-section max-w-6xl mx-auto pb-16 px-6">
          <Heading as="h3" className="mb-8 text-center" size="2xl">
            Everything You Need to Plan Ahead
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
          <Text className="text-sm text-muted-foreground text-center mt-8">
            Once it is approved here, publish it to your channels from the{' '}
            <Link
              href="/products/publishing"
              className="text-foreground underline underline-offset-4"
            >
              Publishing
            </Link>
            .
          </Text>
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
                  icon={<Calendar className="size-5 text-foreground" />}
                />
                <Heading as="h3" size="2xl">
                  Start planning today
                </Heading>
                <PricingStrip />
                <div className="flex flex-row flex-wrap items-center justify-center gap-4">
                  <AgentFirstActions
                    signUpHref={signUpHref}
                    signUpLabel="Create now"
                    trackingName="calendar_cta_click"
                  />
                </div>
              </GridFrameCell>
            </GridFrameRow>
          </GridFrame>
        </section>
        <RelatedLinks
          links={getStandaloneRelatedLinks('/calendar')}
          title="Keep exploring"
        />
      </PageLayout>
    </MarketingEntrance>
  );
}
