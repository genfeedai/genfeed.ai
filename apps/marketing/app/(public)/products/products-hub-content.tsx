import {
  APP_PRODUCT_ACCESS_LABELS,
  type AppProductGroup,
  getAppProductsByGroup,
} from '@data/app-products.data';
import { CardGap, CardPadding } from '@genfeedai/contracts';
import { cdnAsset } from '@helpers/media/cdn/cdn.helper';
import Card from '@ui/card/Card';
import { Heading } from '@ui/typography/heading';
import { Text } from '@ui/typography/text';
import AgentFirstActions from '@web-components/buttons/agent-first-actions/AgentFirstActions';
import MarketingEntrance from '@web-components/MarketingEntrance';
import PageLayout from '@web-components/PageLayout';
import AppProductScreenshot from '@web-components/products/AppProductScreenshot';
import { ArrowRight } from 'lucide-react';
import Image from 'next/image';
import Link from 'next/link';

// The dashboard apps come first: they are where the work from your agent is
// reviewed, published and measured. The creative apps come last.
const HUB_GROUP_ORDER: readonly AppProductGroup[] = [
  'Publish & measure',
  'Operate',
  'Create',
];

const GROUP_DESCRIPTIONS: Record<AppProductGroup, string> = {
  Create: 'Generate, plan and edit images, video and sequences in the app.',
  Operate:
    'Keep every asset in one library, and run workflows and recurring tasks.',
  'Publish & measure':
    'Publish, measure, research what works and keep up with your audience.',
};

export default function ProductsHubContent() {
  return (
    <MarketingEntrance>
      <PageLayout
        compact
        description="Your agent does the work. The dashboard is where you review it, publish it and see what worked. Every Genfeed app below is a real page of the app."
        heroActions={<AgentFirstActions trackingName="products_hero_click" />}
        heroVisual={
          <AppProductScreenshot
            alt="The Genfeed Playground with the prompt bar open and generated images in the canvas"
            isPriority
            src={cdnAsset('/assets/site/products/playground.webp')}
          />
        }
        title="Genfeed products"
      >
        {HUB_GROUP_ORDER.map((group) => (
          <section
            className="gsap-section mx-auto max-w-6xl px-6 pb-24"
            key={group}
          >
            <div className="mb-10 flex max-w-2xl flex-col gap-3">
              <Heading as="h2" size="section">
                {group}
              </Heading>
              <Text variant="lede">{GROUP_DESCRIPTIONS[group]}</Text>
            </div>
            <div className="grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-3">
              {getAppProductsByGroup(group).map((product) => (
                <Link
                  className="group flex rounded-card"
                  href={`/products/${product.slug}`}
                  key={product.slug}
                >
                  <Card
                    bodyClassName="flex-1"
                    className="flex w-full flex-col overflow-hidden"
                    gap={CardGap.NONE}
                    isInteractive
                    padding={CardPadding.NONE}
                  >
                    <Image
                      alt={product.screenshot.alt}
                      className="h-auto w-full border-b border-border outline-media"
                      height={900}
                      sizes="(max-width: 768px) 100vw, (max-width: 1024px) 50vw, 380px"
                      src={product.screenshot.src}
                      width={1440}
                    />
                    <div className="flex flex-1 flex-col p-6">
                      <Heading as="h3" size="xl">
                        {product.name}
                      </Heading>
                      <Text
                        as="p"
                        className="mt-2 leading-6"
                        color="muted"
                        size="sm"
                      >
                        {product.tagline}
                      </Text>
                      <Text
                        as="p"
                        className="mt-4"
                        variant="eyebrow"
                        color="gray-800"
                      >
                        {APP_PRODUCT_ACCESS_LABELS[product.access]}
                      </Text>
                      <Text
                        className="mt-auto inline-flex items-center gap-2 pt-5"
                        size="sm"
                        weight="semibold"
                      >
                        Explore {product.name}
                        <ArrowRight className="size-4 transition-transform group-hover:translate-x-1" />
                      </Text>
                    </div>
                  </Card>
                </Link>
              ))}
            </div>
          </section>
        ))}

        <section className="mx-auto max-w-4xl px-6 pb-24 text-center">
          <Heading as="h2" size="section">
            Start in your agent
          </Heading>
          <Text as="p" className="mx-auto mt-4 max-w-xl" variant="lede">
            Connect Claude, ChatGPT, Codex or Cursor first. Library, Publishing,
            Analytics and Discovery are where its drafts, posts and results show
            up. The creative apps are there when you want to work in the app
            too.
          </Text>
          <div className="mt-8 flex flex-row flex-wrap items-center justify-center gap-4">
            <AgentFirstActions trackingName="products_cta_click" />
          </div>
        </section>
      </PageLayout>
    </MarketingEntrance>
  );
}
