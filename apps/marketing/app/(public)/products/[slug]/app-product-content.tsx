import {
  APP_PRODUCT_ACCESS_LABELS,
  type AppProduct,
  getRelatedAppProducts,
} from '@data/app-products.data';
import { getProductRelatedLinks } from '@data/related-links.data';
import PricingStrip from '@ui/marketing/PricingStrip';
import { Badge } from '@ui/primitives/badge';
import {
  GridFrame,
  GridFrameCell,
  GridFrameRow,
} from '@ui/primitives/grid-frame';
import { Heading } from '@ui/typography/heading';
import { Text } from '@ui/typography/text';
import AgentFirstActions from '@web-components/buttons/agent-first-actions/AgentFirstActions';
import FaqGrid from '@web-components/content/FaqGrid';
import RelatedLinks from '@web-components/content/RelatedLinks';
import MarketingEntrance from '@web-components/MarketingEntrance';
import PageLayout from '@web-components/PageLayout';
import AppProductScreenshot from '@web-components/products/AppProductScreenshot';
import { ArrowRight, Check } from 'lucide-react';
import Link from 'next/link';

interface AppProductContentProps {
  product: AppProduct;
}

function SectionHeading({
  eyebrow,
  title,
}: {
  eyebrow: string;
  title: string;
}) {
  return (
    <div className="mb-10 flex max-w-2xl flex-col gap-4">
      <Text as="p" variant="eyebrow" color="gray-800">
        {eyebrow}
      </Text>
      <Heading as="h2" size="section">
        {title}
      </Heading>
    </div>
  );
}

export default function AppProductContent({ product }: AppProductContentProps) {
  const related = getRelatedAppProducts(product.slug);

  return (
    <MarketingEntrance>
      <PageLayout
        compact
        description={product.tagline}
        heroActions={
          <AgentFirstActions trackingName={`product_${product.slug}_hero`} />
        }
        heroDetails={
          <div className="flex flex-wrap items-center gap-2">
            <Badge>{product.group}</Badge>
            <Badge variant="secondary">
              {APP_PRODUCT_ACCESS_LABELS[product.access]}
            </Badge>
          </div>
        }
        heroVisual={
          <AppProductScreenshot
            alt={product.screenshot.alt}
            isPriority
            src={product.screenshot.src}
          />
        }
        title={`Genfeed ${product.name}`}
      >
        <section className="gsap-section mx-auto max-w-6xl px-6 pb-24">
          <div className="grid gap-12 border-y border-border py-14 lg:grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)] lg:gap-24 lg:py-20">
            <div className="flex flex-col gap-5">
              <Text as="p" variant="eyebrow" color="gray-800">
                What it is
              </Text>
              <Heading as="h2" size="section">
                What is {product.name}?
              </Heading>
            </div>
            <div className="flex flex-col gap-8">
              <Text as="p" className="max-w-xl leading-7" size="base">
                {product.definition}
              </Text>
              <ul className="flex flex-col gap-3">
                {product.highlights.map((highlight) => (
                  <li
                    className="flex items-start gap-3 text-sm text-foreground"
                    key={highlight}
                  >
                    <Check className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                    {highlight}
                  </li>
                ))}
              </ul>
              {product.learnMore ? (
                <Link
                  className="inline-flex items-center gap-2 text-sm font-semibold text-foreground underline underline-offset-4"
                  href={product.learnMore.href}
                >
                  {product.learnMore.label}
                  <ArrowRight className="size-4" />
                </Link>
              ) : null}
            </div>
          </div>
        </section>

        <section className="gsap-section mx-auto max-w-6xl px-6 pb-24">
          <SectionHeading eyebrow="How it works" title="From idea to result" />
          <GridFrame>
            <GridFrameRow as="ol" className="gsap-grid" columns={4}>
              {product.steps.map((step) => (
                <GridFrameCell as="li" className="gsap-card" key={step.title}>
                  <Heading as="h3" size="md">
                    {step.title}
                  </Heading>
                  <Text
                    as="p"
                    className="mt-2 leading-6"
                    color="muted"
                    size="sm"
                  >
                    {step.description}
                  </Text>
                </GridFrameCell>
              ))}
            </GridFrameRow>
          </GridFrame>
        </section>

        <section className="gsap-section mx-auto max-w-6xl px-6 pb-24">
          <SectionHeading
            eyebrow="Use cases"
            title={`What teams use ${product.name} for`}
          />
          <GridFrame>
            <GridFrameRow className="gsap-grid" columns={3}>
              {product.useCases.map((useCase) => (
                <GridFrameCell
                  as="article"
                  className="gsap-card"
                  key={useCase.title}
                >
                  <Heading as="h3" size="md">
                    {useCase.title}
                  </Heading>
                  <Text
                    as="p"
                    className="mt-3 leading-6"
                    color="muted"
                    size="sm"
                  >
                    {useCase.description}
                  </Text>
                </GridFrameCell>
              ))}
            </GridFrameRow>
          </GridFrame>
        </section>

        <section className="gsap-section mx-auto max-w-6xl px-6 pb-24">
          <SectionHeading
            eyebrow="Outputs"
            title={`What ${product.name} produces`}
          />
          <GridFrame>
            <GridFrameRow className="gsap-grid" columns={3}>
              {product.outputs.map((output) => (
                <GridFrameCell
                  as="article"
                  className="gsap-card"
                  key={output.title}
                  padding="lg"
                >
                  <Heading as="h3" size="md">
                    {output.title}
                  </Heading>
                  <Text
                    as="p"
                    className="mt-3 leading-6"
                    color="muted"
                    size="sm"
                  >
                    {output.description}
                  </Text>
                </GridFrameCell>
              ))}
            </GridFrameRow>
          </GridFrame>
        </section>

        <section className="gsap-section mx-auto max-w-4xl px-6 pb-24">
          <SectionHeading
            eyebrow="Access and pricing"
            title="Pay for what you generate"
          />
          <Text
            as="p"
            className="mb-8 max-w-xl leading-7"
            color="muted"
            size="base"
          >
            {APP_PRODUCT_ACCESS_LABELS[product.access]}. You try it on your
            brand first, publishing starts with a plan or credits, and the open
            source Community build is free to self-host.
          </Text>
          <PricingStrip />
        </section>

        <section className="gsap-section mx-auto max-w-6xl px-6 pb-24">
          <SectionHeading
            eyebrow="FAQ"
            title={`${product.name}: common questions`}
          />
          <FaqGrid items={product.faqs} />
        </section>

        {related.length > 0 ? (
          <section className="gsap-section mx-auto max-w-6xl px-6 pb-24">
            <SectionHeading eyebrow="Keep going" title="Works with" />
            <GridFrame>
              <GridFrameRow columns={3}>
                {related.map((item) => (
                  <GridFrameCell
                    as="article"
                    isInteractive
                    key={item.slug}
                    padding="none"
                  >
                    <Link
                      className="group flex h-full flex-col p-6"
                      href={`/products/${item.slug}`}
                    >
                      <Heading as="h3" size="md">
                        {item.name}
                      </Heading>
                      <Text
                        as="p"
                        className="mt-2 leading-6"
                        color="muted"
                        size="sm"
                      >
                        {item.tagline}
                      </Text>
                      <Text
                        className="mt-auto inline-flex items-center gap-2 pt-4"
                        size="sm"
                        weight="semibold"
                      >
                        Learn more
                        <ArrowRight className="size-4 transition-transform group-hover:translate-x-1" />
                      </Text>
                    </Link>
                  </GridFrameCell>
                ))}
              </GridFrameRow>
            </GridFrame>
            <Link
              className="mt-8 inline-flex items-center gap-2 text-sm font-semibold text-foreground underline underline-offset-4"
              href="/products"
            >
              See every Genfeed product
              <ArrowRight className="size-4" />
            </Link>
          </section>
        ) : null}

        <RelatedLinks
          links={getProductRelatedLinks(product.slug)}
          title="More Genfeed products"
        />

        <section className="mx-auto max-w-4xl px-6 pb-16">
          <GridFrame>
            <GridFrameRow>
              <GridFrameCell
                className="flex flex-col items-center gap-6 text-center sm:p-12"
                padding="md"
              >
                <div className="flex flex-col gap-2">
                  <Heading as="h2" size="2xl">
                    Try {product.name}
                  </Heading>
                  <Text as="p" className="mx-auto max-w-lg" color="muted">
                    {product.tagline}.
                  </Text>
                </div>
                <div className="flex flex-row flex-wrap items-center justify-center gap-4">
                  <AgentFirstActions
                    trackingName={`product_${product.slug}_cta`}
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
