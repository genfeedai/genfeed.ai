import { getAppSignUpUrl } from '@data/app-links';
import { PLAN_COPY } from '@genfeedai/pricing';
import { WindowFrame } from '@ui/primitives/window-frame';
import { Text } from '@ui/typography/text';
import AgentFirstActions from '@web-components/buttons/agent-first-actions/AgentFirstActions';
import {
  CtaSection,
  NeuralGrid,
  NeuralGridItem,
  WebSection,
} from '@web-components/content/NeuralGrid';
import MarketingEntrance from '@web-components/MarketingEntrance';
import PageLayout from '@web-components/PageLayout';
import { Layers, LayoutDashboard, LifeBuoy, Users } from 'lucide-react';
import Image from 'next/image';

const BENEFITS = [
  {
    description:
      'One shared library of brand kits, assets, and every generated output your team can reuse.',
    icon: Layers,
    shortLabel: 'Library',
    title: 'Shared brand library',
  },
  {
    description:
      'Roles, approval flows, and organization boundaries so the right people ship the right work.',
    icon: Users,
    shortLabel: 'Roles',
    title: 'Roles and approvals',
  },
  {
    description:
      'Run separate brands, clients, and organizations from one place, without one-off setups.',
    icon: LayoutDashboard,
    shortLabel: 'Brands',
    title: 'Multi-brand operations',
  },
  {
    description:
      'A shared credit pool, managed billing, and priority support for teams in production.',
    icon: LifeBuoy,
    shortLabel: 'Support',
    title: 'Managed billing and support',
  },
];

const TEAMS = [
  {
    description:
      'Brief from your agents, then review and publish across shared workspaces.',
    title: 'Marketing teams',
  },
  {
    description:
      'Manage clients, organizations, brands, and approvals in one managed environment.',
    title: 'Content agencies',
  },
  {
    description:
      'Keep multiple brand systems separate while centralizing billing and operations.',
    title: 'Multi-brand operators',
  },
];

export default function CloudContent() {
  const signUpHref = getAppSignUpUrl('?plan=payg');

  return (
    <MarketingEntrance>
      <PageLayout
        compact
        title="One workspace for your team’s agents"
        description={`Every teammate connects their own agent to the same brand library, roles, approvals and credit pool. Shared seats start on ${PLAN_COPY.team.name}; ${PLAN_COPY.payg.name}, ${PLAN_COPY.creator.name} and ${PLAN_COPY.pro.name} are one seat. The dashboard is where the team reviews, publishes and measures.`}
      >
        {/* Benefits */}
        <WebSection maxWidth="xl">
          <NeuralGrid columns={4} className="gsap-grid">
            {BENEFITS.map((benefit) => (
              <NeuralGridItem
                key={benefit.title}
                className="gsap-card"
                icon={benefit.icon}
                title={benefit.title}
                description={benefit.description}
              />
            ))}
          </NeuralGrid>
        </WebSection>

        {/* Dashboard Preview */}
        <WebSection maxWidth="lg" bg="subtle">
          <WindowFrame bodyClassName="aspect-[16/9]" label="app.genfeed.ai">
            <div className="absolute inset-0 grid grid-cols-3 gap-2 p-6">
              {[
                {
                  alt: 'Cloud content - fashion',
                  src: 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=400&q=80&fit=crop',
                },
                {
                  alt: 'Cloud content - video',
                  src: 'https://images.unsplash.com/photo-1574717024653-61fd2cf4d44d?w=400&q=80&fit=crop',
                },
                {
                  alt: 'Cloud content - creative',
                  src: 'https://images.unsplash.com/photo-1618005182384-a83a8bd57fbe?w=400&q=80&fit=crop',
                },
              ].map((img) => (
                <div
                  className="relative overflow-hidden rounded-md"
                  key={img.alt}
                >
                  <Image
                    alt={img.alt}
                    className="object-cover outline-media"
                    fill
                    sizes="(max-width: 768px) 33vw, 25vw"
                    src={img.src}
                  />
                </div>
              ))}
            </div>
          </WindowFrame>
        </WebSection>

        {/* Who is it for */}
        <WebSection maxWidth="xl" className="gsap-section">
          <div className="text-center mb-16">
            <Text as="p" className="mx-auto max-w-xl" variant="lede">
              Built for agencies, marketing teams, and operators managing
              multiple brands or organizations
            </Text>
          </div>

          <NeuralGrid columns={3}>
            {TEAMS.map((team) => (
              <NeuralGridItem
                key={team.title}
                title={team.title}
                description={team.description}
              />
            ))}
          </NeuralGrid>
        </WebSection>

        {/* Pricing CTA */}
        <CtaSection
          title="Connect your team’s agents"
          description={`On ${PLAN_COPY.team.name}, ${PLAN_COPY.scale.name} and ${PLAN_COPY.enterprise.name}, every teammate connects their own agent to the same workspace, brand library, and approvals.`}
        >
          <AgentFirstActions
            signUpHref={signUpHref}
            trackingName="cloud_cta_click"
          />
        </CtaSection>
      </PageLayout>
    </MarketingEntrance>
  );
}
