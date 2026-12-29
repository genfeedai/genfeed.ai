import { getAgentClientChannels } from '@data/agent-client-channels.data';
import { GENFEED_PUBLIC_MCP_URL } from '@data/agent-clients.data';
import { getIntegrationBySlug } from '@data/integrations.data';
import {
  isMcpChannelSlug,
  MCP_CHANNEL_PLATFORM,
  MCP_CHANNEL_SLUGS,
} from '@data/mcp-channels.data';
import { getMcpConnectFamilies } from '@data/mcp-page.data';
import { MCP_PAGE_COPY as copy } from '@data/mcp-page-copy.data';
import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import CommandBlock from '@public/agent-clients/agent-client-command-block';
import McpConnect from '@public/mcp/mcp-connect';
import McpDraftExample from '@public/mcp/mcp-draft-example';
import PlatformBadge from '@ui/display/platform-badge/PlatformBadge';
import VideoPlayer from '@ui/display/video-player/VideoPlayer';
import { Button } from '@ui/primitives/button';
import {
  GridFrame,
  GridFrameCell,
  GridFrameRow,
} from '@ui/primitives/grid-frame';
import { Heading } from '@ui/typography/heading';
import { Text } from '@ui/typography/text';
import ConnectAgentButton from '@web-components/buttons/connect-agent/ConnectAgentButton';
import { CtaSection } from '@web-components/content/NeuralGrid';
import {
  HOME_OUTPUT_CAROUSEL_ASSETS,
  HOME_TREND_ADS,
  HOME_TREND_WALL,
} from '@web-components/home/_assets';
import HomePublishScene from '@web-components/home/_publish-scene';
import MarketingEntrance from '@web-components/MarketingEntrance';
import PageLayout from '@web-components/PageLayout';
import { getHomeCopy } from '@website-src/i18n/copy/home';
import Image from 'next/image';
import Link from 'next/link';
import { Fragment, type ReactNode } from 'react';

const SECTION = 'gsap-section container mx-auto px-6 py-12 sm:py-20';
const LINK = 'font-semibold text-foreground underline underline-offset-4';

const IMAGE = HOME_TREND_WALL.find((tile) => tile.id === 'dropper');
const VIDEO = HOME_OUTPUT_CAROUSEL_ASSETS.find(
  (asset) => asset.format === 'Images',
);
const ARTICLE = HOME_OUTPUT_CAROUSEL_ASSETS.find(
  (asset) => asset.format === 'Articles & newsletters',
);

/** Channels an agent publishes to that have no `/mcp/<channel>` page. */
const MORE_CHANNELS = getAgentClientChannels().filter(
  ({ slug }) => !isMcpChannelSlug(slug),
);

function SectionIntro({
  lede,
  title,
}: {
  lede: string;
  title: string;
}): React.ReactElement {
  return (
    <div className="max-w-2xl">
      <Heading as="h2" size="section">
        {title}
      </Heading>
      <Text as="p" className="mt-4" variant="lede">
        {lede}
      </Text>
    </div>
  );
}

/** Generated media for each example, in the order of `copy.examples`. */
const EXAMPLE_MEDIA: readonly ReactNode[] = [
  IMAGE ? (
    <Image
      alt="Generated product photo of an amber serum bottle"
      className="object-cover outline-media"
      fill
      key="image"
      sizes="(min-width: 768px) 33vw, 100vw"
      src={IMAGE.src}
    />
  ) : null,
  VIDEO ? (
    <VideoPlayer
      ariaLabel="Generated product video of a serum bottle and a cream jar"
      className="size-full"
      key="video"
      mediaClassName="size-full object-cover"
      mediaProps={{
        loop: true,
        muted: true,
        poster: VIDEO.poster,
        preload: 'none',
      }}
      src={VIDEO.mp4}
      webmSrc={VIDEO.webm}
    />
  ) : null,
  ARTICLE ? (
    <Image
      alt={ARTICLE.alt}
      className="object-cover outline-media"
      fill
      key="article"
      sizes="(min-width: 768px) 33vw, 100vw"
      src={ARTICLE.poster}
    />
  ) : null,
];

export default function McpContent(): React.ReactElement {
  const home = getHomeCopy('en');

  return (
    <MarketingEntrance hero={false} sections={false}>
      <PageLayout
        compact
        description={copy.lede}
        heroActions={
          <div className="flex w-full max-w-xl flex-col gap-6" id="connect">
            <CommandBlock
              label={copy.addressLabel}
              value={GENFEED_PUBLIC_MCP_URL}
            />
            <McpConnect families={getMcpConnectFamilies()} />
          </div>
        }
        heroVisual={<McpDraftExample />}
        title={copy.h1}
      >
        <section className={SECTION}>
          <SectionIntro lede={copy.canLede} title={copy.canTitle} />
          <ul className="mt-10 grid gap-x-6 gap-y-10 md:grid-cols-3">
            {copy.examples.map((example, index) => (
              <li className="flex flex-col gap-4" key={example.ask}>
                <div className="relative aspect-[4/5] overflow-hidden rounded-lg">
                  {EXAMPLE_MEDIA[index]}
                </div>
                <div className="flex flex-col gap-2">
                  <Heading as="h3" size="lg">
                    &ldquo;{example.ask}&rdquo;
                  </Heading>
                  <Text as="p" color="muted">
                    {example.result}
                  </Text>
                </div>
              </li>
            ))}
          </ul>
          <ul className="mt-12 border-b border-border">
            {copy.moreAsks.map((example) => (
              <li
                className="grid gap-2 border-t border-border py-5 md:grid-cols-2 md:gap-6"
                key={example.ask}
              >
                <Text as="p" size="lg" weight="semibold">
                  &ldquo;{example.ask}&rdquo;
                </Text>
                <Text as="p" color="muted">
                  {example.result}
                </Text>
              </li>
            ))}
          </ul>
        </section>

        <section className={SECTION}>
          <SectionIntro lede={copy.reviewLede} title={copy.reviewTitle} />
          <HomePublishScene
            avatar={HOME_TREND_ADS[0] ?? ''}
            copy={home.loop.scene}
            image={HOME_TREND_ADS[0] ?? ''}
            post={home.product.posts}
          />
          <ol className="mt-10 grid gap-x-10 gap-y-8 md:grid-cols-3">
            {copy.reviewPoints.map((point) => (
              <li
                className="flex flex-col gap-2 border-t border-border pt-5"
                key={point.title}
              >
                <Heading as="h3" size="lg">
                  {point.title}
                </Heading>
                <Text as="p" color="muted">
                  {point.body}
                </Text>
              </li>
            ))}
          </ol>
        </section>

        <section className={SECTION}>
          <SectionIntro lede={copy.channelsLede} title={copy.channelsTitle} />
          <GridFrame className="mt-10">
            <GridFrameRow as="ul" columns={3}>
              {MCP_CHANNEL_SLUGS.map((slug) => (
                <GridFrameCell as="li" isInteractive key={slug} padding="none">
                  <Link
                    className="flex items-center gap-3 px-6 py-5 font-semibold text-foreground"
                    href={`/mcp/${slug}`}
                  >
                    <PlatformBadge
                      platform={MCP_CHANNEL_PLATFORM[slug]}
                      showLabel={false}
                    />
                    {getIntegrationBySlug(slug)?.name ?? slug} MCP server
                  </Link>
                </GridFrameCell>
              ))}
              <GridFrameCell as="li" isInteractive padding="none">
                <Link
                  className="flex items-center px-6 py-5 font-semibold text-foreground"
                  href="/mcp/schedule-social-posts"
                >
                  Schedule across channels
                </Link>
              </GridFrameCell>
            </GridFrameRow>
          </GridFrame>
          <Text as="p" className="mt-6" color="muted">
            Your agent also publishes to{' '}
            {MORE_CHANNELS.map(({ name, slug }, index) => (
              <Fragment key={slug}>
                {index === 0
                  ? ''
                  : index === MORE_CHANNELS.length - 1
                    ? ' and '
                    : ', '}
                <Link className={LINK} href={`/integrations/${slug}`}>
                  {name}
                </Link>
              </Fragment>
            ))}
            . Calling Genfeed from your own code? See the{' '}
            <Link className={LINK} href="/developers">
              developer hub
            </Link>
            .
          </Text>
        </section>

        <CtaSection description={copy.ctaBody} title={copy.ctaTitle}>
          <ConnectAgentButton
            label="Connect Agent"
            trackingName="mcp_cta_click"
          />
          <Button
            asChild
            size={ButtonSize.PUBLIC}
            variant={ButtonVariant.SECONDARY}
            withWrapper={false}
          >
            <Link href="/pricing">View pricing</Link>
          </Button>
        </CtaSection>
      </PageLayout>
    </MarketingEntrance>
  );
}
