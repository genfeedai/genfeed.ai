import { getAppSignUpUrl } from '@data/app-links';
import { modelAnchorId, modelDetailHref } from '@data/model-credits';
import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { modelCoverUrl } from '@genfeedai/helpers/media/model-cover/model-cover.helper';
import type { PublicModelCatalogItem } from '@public/models/models-loader';
import { Badge } from '@ui/primitives/badge';
import { Heading } from '@ui/typography/heading';
import { Text } from '@ui/typography/text';
import ButtonTracked from '@web-components/buttons/tracked/ButtonTracked';
import MarketingEntrance from '@web-components/MarketingEntrance';
import PageLayout from '@web-components/PageLayout';
import { ArrowRight, RefreshCw } from 'lucide-react';
import Image from 'next/image';
import Link from 'next/link';

const SEPARATOR_CHAR_PATTERN = /[-_]/;

interface ModelsContentProps {
  models: PublicModelCatalogItem[] | null;
}

const CATEGORY_ORDER = [
  'video',
  'video-edit',
  'video-upscale',
  'image',
  'image-edit',
  'image-upscale',
  'voice',
  'avatar',
  'music',
  'text',
  'embedding',
];

function titleCase(value: string): string {
  return value
    .split(SEPARATOR_CHAR_PATTERN)
    .filter(Boolean)
    .map((part) => `${part.charAt(0).toUpperCase()}${part.slice(1)}`)
    .join(' ');
}

function groupModels(models: PublicModelCatalogItem[]) {
  const groups = new Map<string, PublicModelCatalogItem[]>();

  for (const model of models) {
    const group = groups.get(model.category) ?? [];
    group.push(model);
    groups.set(model.category, group);
  }

  return [...groups.entries()].sort(([left], [right]) => {
    const leftIndex = CATEGORY_ORDER.indexOf(left);
    const rightIndex = CATEGORY_ORDER.indexOf(right);

    if (leftIndex === -1 && rightIndex === -1) {
      return left.localeCompare(right);
    }
    if (leftIndex === -1) {
      return 1;
    }
    if (rightIndex === -1) {
      return -1;
    }
    return leftIndex - rightIndex;
  });
}

function ModelCover({ modelKey }: { modelKey: string }) {
  const coverUrl = modelCoverUrl(modelKey);
  return coverUrl ? (
    <Image
      alt=""
      className="aspect-video w-full rounded-lg object-cover outline-media sm:w-44"
      height={270}
      loading="lazy"
      src={coverUrl}
      width={480}
    />
  ) : null;
}

function CatalogSignal({ models }: ModelsContentProps) {
  const modelCount = models?.length ?? 0;
  const categoryCount = new Set(models?.map((model) => model.category)).size;
  const providerCount = new Set(models?.map((model) => model.provider)).size;

  return (
    <div className="w-full max-w-xl border-l border-border pl-7 sm:pl-10">
      {models && models.length > 0 ? (
        <div className="mt-6 grid grid-cols-3 gap-3 sm:gap-5">
          {[
            { label: 'Models', value: modelCount },
            { label: 'Formats', value: categoryCount },
            { label: 'Providers', value: providerCount },
          ].map((item) => (
            <div key={item.label}>
              <Text className="text-4xl font-semibold tracking-tight text-foreground sm:text-5xl">
                {item.value}
              </Text>
              <Text className="mt-3 text-sm text-muted-foreground">
                {item.label}
              </Text>
            </div>
          ))}
        </div>
      ) : (
        <div className="mt-6 flex items-center gap-3 text-muted-foreground">
          <RefreshCw className="size-5" />
          <Text>
            {models
              ? 'No public models are currently listed'
              : 'Catalog connection unavailable'}
          </Text>
        </div>
      )}
      <Text className="mt-7 max-w-md text-sm leading-6 text-muted-foreground">
        Read from the same public registry as the app and refreshed hourly.
      </Text>
      {/*
        A catalog answers "what can I run", never "which one wins". The bench
        is the only page that answers the second question, and this is where
        people ask it. Placed outside the catalog branches so the link survives
        a registry outage.
      */}
      <Link
        className="mt-5 inline-flex items-center gap-2 text-sm font-medium text-foreground underline-offset-4 hover:underline"
        href="/benchmark"
      >
        See how they compare on the benchmark
        <ArrowRight className="size-4" />
      </Link>
      <Link
        className="mt-3 flex min-h-11 items-center gap-2 text-sm font-medium text-foreground underline-offset-4 hover:underline"
        href="/tools/ai-model-selector"
      >
        Find a model with the free AI model selector
        <ArrowRight className="size-4" />
      </Link>
    </div>
  );
}

export default function ModelsContent({ models }: ModelsContentProps) {
  const groups = models ? groupModels(models) : [];

  return (
    <MarketingEntrance>
      <PageLayout
        compact
        description="The models available in Genfeed, read directly from the product registry."
        heroActions={
          <>
            <ButtonTracked
              asChild
              size={ButtonSize.PUBLIC}
              trackingData={{ action: 'start_creating_models' }}
              trackingName="models_hero_click"
            >
              <a href={getAppSignUpUrl()}>
                Start creating
                <ArrowRight className="size-4" />
              </a>
            </ButtonTracked>
            <ButtonTracked
              asChild
              size={ButtonSize.PUBLIC}
              trackingData={{ action: 'explore_playground_models' }}
              trackingName="models_hero_click"
              variant={ButtonVariant.SECONDARY}
            >
              <Link href="/products/playground">Explore Playground</Link>
            </ButtonTracked>
          </>
        }
        heroVisual={<CatalogSignal models={models} />}
        title="Models"
      >
        {models === null ? (
          <section className="container mx-auto px-6 pb-16 md:pb-32">
            <div className="max-w-3xl border-y border-border py-16">
              <Heading as="h2" size="section">
                The registry could not be reached.
              </Heading>
              <Text className="mt-5 max-w-xl text-base leading-7 text-muted-foreground">
                This page never substitutes a hardcoded list. Try again when the
                public catalog connection is restored.
              </Text>
            </div>
          </section>
        ) : models.length === 0 ? (
          <section className="container mx-auto px-6 pb-16 md:pb-32">
            <div className="max-w-3xl border-y border-border py-16">
              <Heading as="h2" size="section">
                No public models are listed yet.
              </Heading>
              <Text className="mt-5 max-w-xl text-base leading-7 text-muted-foreground">
                The page is connected to the registry and will populate when a
                model is published for public use.
              </Text>
            </div>
          </section>
        ) : (
          <div className="container mx-auto px-6 pb-16 md:pb-32">
            <div className="mb-20 flex flex-col justify-between gap-6 border-b border-border pb-10 sm:flex-row sm:items-end">
              <div>
                <Heading as="h2" size="section">
                  Choose by output
                </Heading>
              </div>
              <Text className="max-w-md text-sm leading-6 text-muted-foreground">
                Availability, defaults, and capabilities update from the
                registry. Nothing on this page is maintained by hand.
              </Text>
            </div>

            <div className="space-y-24">
              {groups.map(([category, categoryModels]) => (
                <section
                  className="gsap-section grid gap-10 lg:grid-cols-[minmax(12rem,0.35fr)_minmax(0,1fr)] lg:gap-20"
                  key={category}
                >
                  <div>
                    <Heading as="h2" size="section">
                      {titleCase(category)}
                    </Heading>
                    <Text className="mt-3 text-sm text-muted-foreground">
                      {categoryModels.length}{' '}
                      {categoryModels.length === 1 ? 'model' : 'models'}
                    </Text>
                  </div>

                  <ol className="border-t border-border">
                    {categoryModels.map((model) => (
                      <li
                        className="flex scroll-mt-24 flex-col gap-5 border-b border-border py-7 sm:flex-row sm:py-8"
                        id={modelAnchorId(model.key)}
                        key={model.id}
                      >
                        <ModelCover modelKey={model.key} />
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <Heading
                              as="h3"
                              className="tracking-tight"
                              size="xl"
                            >
                              <Link
                                className="underline-offset-4 hover:underline"
                                href={modelDetailHref(model.key)}
                              >
                                {model.label}
                              </Link>
                            </Heading>
                            {model.isDefault ? (
                              <Badge variant="secondary">Default</Badge>
                            ) : null}
                          </div>
                          {model.description ? (
                            <Text className="mt-3 max-w-2xl text-sm leading-6 text-muted-foreground">
                              {model.description}
                            </Text>
                          ) : null}
                          {model.capabilities.length > 0 ? (
                            <div className="mt-4 flex flex-wrap gap-x-4 gap-y-2">
                              {model.capabilities
                                .slice(0, 4)
                                .map((capability) => (
                                  <Text
                                    className="text-xs text-muted-foreground"
                                    key={capability}
                                  >
                                    {titleCase(capability)}
                                  </Text>
                                ))}
                            </div>
                          ) : null}
                        </div>
                        <Text className="text-sm text-muted-foreground sm:pt-1">
                          {titleCase(model.provider)}
                        </Text>
                      </li>
                    ))}
                  </ol>
                </section>
              ))}
            </div>
          </div>
        )}
      </PageLayout>
    </MarketingEntrance>
  );
}
