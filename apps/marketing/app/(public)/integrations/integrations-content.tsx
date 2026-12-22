import { integrations } from '@data/integrations.data';
import type { IconType } from '@genfeedai/contracts/interfaces/ui/icon.interface';
import {
  DiscordIcon,
  FacebookIcon,
  GhostIcon,
  InstagramIcon,
  LinkedinIcon,
  MastodonIcon,
  MediumIcon,
  PinterestIcon,
  RedditIcon,
  ShopifyIcon,
  SlackIcon,
  SnapchatIcon,
  TelegramIcon,
  ThreadsIcon,
  TiktokIcon,
  TwitchIcon,
  WhatsappIcon,
  WordpressIcon,
  XTwitterIcon,
  YoutubeIcon,
} from '@genfeedai/helpers/ui/icons/brands';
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
import HeroProofRail from '@web-components/marketing/HeroProofRail';
import PageLayout from '@web-components/PageLayout';
import { ArrowRight, Newspaper, Sparkles, Star } from 'lucide-react';
import Link from 'next/link';

const ICON_MAP: Record<string, IconType> = {
  DiscordIcon,
  FacebookIcon,
  GhostIcon,
  InstagramIcon,
  LinkedinIcon,
  MastodonIcon,
  MediumIcon,
  PinterestIcon,
  RedditIcon,
  ShopifyIcon,
  SlackIcon,
  SnapchatIcon,
  Star,
  TelegramIcon,
  ThreadsIcon,
  TiktokIcon,
  TwitchIcon,
  WhatsappIcon,
  WordpressIcon,
  XTwitterIcon,
  YoutubeIcon,
  Newspaper,
};

const featuredIntegrations = integrations.slice(0, 4);

const HERO_PROOF = (
  <HeroProofRail
    items={[
      {
        label: 'Coverage',
        value: `${integrations.length} channels: social networks, blogs, newsletters and chat apps.`,
      },
      {
        label: 'Workflow',
        value:
          'Your agent drafts and schedules. Publishing and analytics stay in one dashboard.',
      },
      {
        label: 'Focus',
        value:
          'One set of connected channels for every agent you use. YouTube is available only in the Genfeed app.',
      },
    ]}
    title="Channel proof"
  />
);

const HERO_VISUAL = (
  <EditorialPoster
    detail="Each platform page lists the formats Genfeed can send there and what comes back."
    eyebrow="Channel map"
    footer={
      <span>{featuredIntegrations.map((item) => item.name).join(' / ')}</span>
    }
    items={featuredIntegrations.map((integration) => ({
      label: integration.name,
      value: integration.tagline,
    }))}
    subtitle="Formats by platform"
    title="Every channel, one brief"
  />
);

export default function IntegrationsContent() {
  return (
    <MarketingEntrance>
      <PageLayout
        heroActions={
          <AgentFirstActions trackingName="integrations_hero_click" />
        }
        heroProof={HERO_PROOF}
        heroVisual={HERO_VISUAL}
        compact
        title="Integrations"
        description="Connect the channels your agent publishes to. It drafts and schedules, you review, and Genfeed publishes to the platforms you connect. YouTube is available only in the Genfeed app."
      >
        {/* Platform Grid */}
        <section className="gsap-hero max-w-6xl mx-auto py-16 px-6">
          <GridFrame>
            <GridFrameRow as="ul" className="gsap-grid" columns={3}>
              {integrations.map((integration) => {
                const Icon = ICON_MAP[integration.icon];
                return (
                  <GridFrameCell
                    as="li"
                    className="gsap-card"
                    isInteractive
                    key={integration.slug}
                    padding="none"
                  >
                    <Link
                      href={`/integrations/${integration.slug}`}
                      className="group flex h-full flex-col p-8"
                    >
                      <CardIcon
                        className="mb-5 transition-colors group-hover:border-border-strong"
                        tone="neutral"
                        size="lg"
                        isBordered
                        icon={
                          Icon && (
                            <Icon className="size-5 text-muted-foreground transition-colors group-hover:text-foreground" />
                          )
                        }
                      />
                      <Heading as="h3" className="mb-2" size="lg">
                        {integration.name}
                      </Heading>
                      <Text
                        as="p"
                        className="mb-6 flex-1 leading-relaxed"
                        color="muted"
                        size="sm"
                      >
                        {integration.tagline}
                      </Text>
                      <div className="flex flex-row items-center gap-1.5 text-xs font-medium text-muted-foreground transition-colors group-hover:text-foreground">
                        <Text>Explore</Text>
                        <ArrowRight className="size-3.5 transition-transform group-hover:translate-x-0.5" />
                      </div>
                    </Link>
                  </GridFrameCell>
                );
              })}
            </GridFrameRow>
          </GridFrame>
        </section>

        {/* CTA */}
        <section className="gsap-section max-w-4xl mx-auto pb-16 px-6">
          <GridFrame>
            <GridFrameRow>
              <GridFrameCell className="flex flex-col items-center gap-6 text-center sm:p-12">
                <CardIcon
                  tone="neutral"
                  size="lg"
                  isBordered
                  icon={<Sparkles className="size-5 text-foreground" />}
                />
                <div>
                  <Heading as="h3" className="mb-2" size="2xl">
                    Your agent, your channels
                  </Heading>
                  <Text as="p" className="mx-auto max-w-lg" color="muted">
                    Connect your agent, then connect your channels. Review
                    drafts and publish to your platforms from one dashboard.
                  </Text>
                </div>
                <div className="flex flex-row flex-wrap items-center justify-center gap-4">
                  <AgentFirstActions trackingName="integrations_cta_click" />
                </div>
              </GridFrameCell>
            </GridFrameRow>
          </GridFrame>
        </section>
      </PageLayout>
    </MarketingEntrance>
  );
}
