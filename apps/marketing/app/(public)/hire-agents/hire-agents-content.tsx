import { getAppSignUpUrl } from '@data/app-links';
import { CardGap, CardPadding } from '@genfeedai/contracts';
import { cn } from '@helpers/formatting/cn/cn.util';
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
import MarketingEntrance from '@web-components/MarketingEntrance';
import EditorialPoster from '@web-components/marketing/EditorialPoster';
import PageLayout from '@web-components/PageLayout';
import { Cpu, RefreshCw, Rocket, Sparkles, Users, Zap } from 'lucide-react';

const AGENT_ROLES = ['Research', 'Creative', 'Publishing', 'Approval'];

const FEATURES = [
  {
    description:
      'Hire specialized agents for research, creative, and publishing so every stage of content has an owner.',
    icon: Users,
    title: 'Specialized agents',
  },
  {
    description:
      'Set goals and guardrails once, then let agents execute the work inside the boundaries you define.',
    icon: Cpu,
    title: 'Goals and Guardrails',
  },
  {
    description:
      'Agents research, draft, and publish each campaign on a schedule. Every post waits for your review by default, until you switch an agent to auto-publish.',
    icon: Zap,
    title: 'Campaign autopilot',
  },
];

const STEPS = [
  {
    icon: Users,
    label: 'Connect',
    sublabel: 'Connect your agent, or choose Genfeed’s own agents',
  },
  {
    icon: Sparkles,
    label: 'Brief',
    sublabel: 'Set goals, guardrails, and brand direction',
  },
  {
    icon: RefreshCw,
    label: 'Autopilot',
    sublabel: 'Agents research, draft, and publish on schedule',
  },
  {
    icon: Rocket,
    label: 'Review',
    sublabel: 'Review each post, or let it auto-publish',
  },
];

const HERO_VISUAL = (
  <EditorialPoster
    detail="Research, creative, and publishing agents work from one brief and one schedule."
    eyebrow="Agent roster"
    footer={<span>Agents run inside the guardrails you set</span>}
    items={[
      {
        label: 'Roles',
        value: 'Research, creative, publishing, and approval agents.',
      },
      {
        label: 'Control',
        value: 'Goals and guardrails you define before agents execute.',
      },
      {
        label: 'Workflow',
        value: 'Connect -> brief -> review -> autopilot.',
      },
      {
        label: 'Outcome',
        value:
          'Campaigns on schedule. Review first, auto-publish when you trust it.',
      },
    ]}
    subtitle="Review by default, autopilot when you choose"
    title="Your content team of agents"
  />
);

export default function HireAgentsContent() {
  const signUpHref = getAppSignUpUrl('?plan=payg');

  return (
    <MarketingEntrance>
      <PageLayout
        heroActions={
          <AgentFirstActions
            signUpHref={signUpHref}
            signUpLabel="Create now"
            trackingName="hire_agents_hero_click"
          />
        }
        heroVisual={HERO_VISUAL}
        compact
        title="Hire agents"
        description="Put agents to work on a content schedule, yours over MCP or Genfeed’s own. Review every post, or switch on auto-publish."
      >
        {/* Highlight Card */}
        <section className="gsap-section max-w-4xl mx-auto pb-16 px-6">
          <Card
            bodyClassName="items-center md:flex-row"
            gap={CardGap.LG}
            padding={CardPadding.XL}
          >
            <CardIcon
              tone="neutral"
              size="2xl"
              isBordered
              icon={<Users className="size-5 text-foreground" />}
            />
            <div className="flex w-full min-w-0 flex-col gap-3">
              <Heading as="h3" size="2xl">
                A Content Team on Your Terms
              </Heading>
              <Text as="p" color="muted">
                Connect the agent you already use, or hire Genfeed’s agents for
                research, creative, and publishing. Set goals and guardrails,
                then let them execute campaigns on schedule while you review the
                work in the dashboard.
              </Text>
            </div>
          </Card>
        </section>

        {/* Agent Roster Showcase */}
        <section className="max-w-4xl mx-auto pb-16 px-6">
          <GridFrame>
            <GridFrameRow as="ul" className="grid-cols-2" columns={4}>
              {AGENT_ROLES.map((role) => (
                <GridFrameCell
                  as="li"
                  className="flex aspect-square items-center justify-center"
                  key={role}
                >
                  <Text
                    className="text-center tracking-tight"
                    color="muted"
                    size="sm"
                    weight="semibold"
                  >
                    {role}
                  </Text>
                </GridFrameCell>
              ))}
            </GridFrameRow>
          </GridFrame>
        </section>

        {/* Features Grid */}
        <section className="gsap-section max-w-6xl mx-auto pb-16 px-6">
          <Heading as="h3" className="text-center mb-8" size="2xl">
            Built for Autopilot
          </Heading>
          <GridFrame>
            <GridFrameRow className="gsap-grid" columns={2}>
              {FEATURES.map((feature, index) => {
                const Icon = feature.icon;
                return (
                  <GridFrameCell
                    as="article"
                    className={cn('gsap-card', index === 0 && 'sm:col-span-2')}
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
                    <Heading as="h4" className="mb-2" size="xl">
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
          <Heading as="h3" className="text-center mb-12" size="2xl">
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
                    <Text as="p" color="muted" size="sm">
                      {step.sublabel}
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
            <GridFrameRow columns={1}>
              <GridFrameCell className="flex flex-col items-center text-center sm:p-12">
                <Users className="mb-4 size-5 text-foreground" />
                <Heading as="h3" className="mb-6" size="2xl">
                  Hire your content team today
                </Heading>
                <PricingStrip className="mb-6" />
                <div className="flex flex-row flex-wrap items-center justify-center gap-4">
                  <AgentFirstActions
                    signUpHref={signUpHref}
                    signUpLabel="Create now"
                    trackingName="hire_agents_cta_click"
                  />
                </div>
              </GridFrameCell>
            </GridFrameRow>
          </GridFrame>
        </section>
      </PageLayout>
    </MarketingEntrance>
  );
}
