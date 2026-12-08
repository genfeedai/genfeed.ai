import { getAppSignUpUrl } from '@data/app-links';
import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import type { PublicModelDetail } from '@genfeedai/contracts/interfaces';
import ModelBenchmarkComparisonSection from '@public/models/[slug]/model-benchmark-comparison';
import type { ModelBenchmarkSummary } from '@public/models/[slug]/model-benchmark-loader';
import ModelPricingExplorer from '@public/models/[slug]/model-pricing-explorer';
import { Badge } from '@ui/primitives/badge';
import { Text } from '@ui/typography/text';
import ButtonTracked from '@web-components/buttons/tracked/ButtonTracked';
import MarketingEntrance from '@web-components/MarketingEntrance';
import PageLayout from '@web-components/PageLayout';
import { ArrowLeft, ArrowRight, Share2 } from 'lucide-react';
import Link from 'next/link';

const WORD_SEPARATOR_PATTERN = /[-_]/;

interface ModelDetailContentProps {
  benchmark?: ModelBenchmarkSummary | null;
  model: PublicModelDetail;
}

function titleCase(value: string): string {
  return value
    .split(WORD_SEPARATOR_PATTERN)
    .filter(Boolean)
    .map((part) => `${part.charAt(0).toUpperCase()}${part.slice(1)}`)
    .join(' ');
}

function buildShareOnXUrl(model: PublicModelDetail): string {
  const url = `https://genfeed.ai/models/${model.slug}`;
  const providerCount = new Set(
    model.providers
      .filter((offer) => offer.isActive)
      .map((offer) => offer.provider),
  ).size;
  const text = `${model.label} (${model.key}) live pricing & multi-provider routing${providerCount > 1 ? ` across ${providerCount} providers` : ''} on Genfeed`;
  return `https://x.com/intent/tweet?text=${encodeURIComponent(text)}&url=${encodeURIComponent(url)}`;
}

export default function ModelDetailContent({
  benchmark,
  model,
}: ModelDetailContentProps) {
  const durationLabel =
    model.durations.length >= 2
      ? `${Math.min(...model.durations)}–${Math.max(...model.durations)} seconds${model.defaultDuration ? ` (default ${model.defaultDuration}s)` : ''}`
      : model.defaultDuration
        ? `${model.defaultDuration} seconds`
        : '-';
  const ratiosLabel =
    model.aspectRatios.length > 0 ? model.aspectRatios.join(' · ') : '-';

  return (
    <MarketingEntrance>
      <PageLayout
        compact
        description={
          model.description ??
          `${model.label} (${model.key}) live pricing, provider offers, and capabilities on Genfeed.`
        }
        heroActions={
          <>
            <ButtonTracked
              asChild
              size={ButtonSize.PUBLIC}
              trackingData={{
                action: 'run_model_studio',
                modelKey: model.key,
              }}
              trackingName="model_detail_hero_click"
            >
              <a href={getAppSignUpUrl()}>
                Run in Studio
                <ArrowRight className="size-4" />
              </a>
            </ButtonTracked>
            <ButtonTracked
              asChild
              size={ButtonSize.PUBLIC}
              trackingData={{
                action: 'share_model_on_x',
                modelKey: model.key,
              }}
              trackingName="model_detail_share_click"
              variant={ButtonVariant.SECONDARY}
            >
              <a
                href={buildShareOnXUrl(model)}
                rel="noreferrer"
                target="_blank"
              >
                <Share2 className="size-4" />
                Share on X
              </a>
            </ButtonTracked>
          </>
        }
        heroVisual={
          <div className="w-full max-w-md border-l border-foreground/10 pl-7 sm:pl-10">
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="secondary">{titleCase(model.category)}</Badge>
              {model.qualityTier ? (
                <Badge variant="outline">
                  {titleCase(model.qualityTier)} quality
                </Badge>
              ) : null}
              {model.isDefault ? <Badge>Default</Badge> : null}
            </div>
            <Text className="mt-4 font-mono text-xs text-foreground/60">
              {model.key}
            </Text>
            <Link
              className="mt-5 inline-flex items-center gap-2 text-sm font-medium text-foreground/80 underline-offset-4 hover:text-foreground hover:underline"
              href="/models"
            >
              <ArrowLeft className="size-4" />
              All models
            </Link>
          </div>
        }
        title={model.label}
      >
        <div className="container mx-auto space-y-12 px-6 pb-20 md:pb-32">
          <ModelPricingExplorer model={model} />
          {benchmark ? (
            <ModelBenchmarkComparisonSection
              benchmark={benchmark}
              model={model}
            />
          ) : null}

          {/* Capabilities & billing specs */}
          <section className="space-y-3">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="text-base font-semibold text-foreground">
                Capabilities &amp; specifications
              </h2>
              <span className="text-xs text-foreground/60">
                Unified logical contract across routed providers
              </span>
            </div>

            <div className="grid gap-x-10 gap-y-2 rounded-lg border border-foreground/10 bg-foreground/5 p-5 sm:grid-cols-2">
              <div className="flex justify-between gap-4 border-b border-foreground/10 py-2 text-sm">
                <span className="text-foreground/60">Canonical ID</span>
                <span className="font-mono text-xs font-medium text-foreground">
                  {model.key}
                </span>
              </div>
              <div className="flex justify-between gap-4 border-b border-foreground/10 py-2 text-sm">
                <span className="text-foreground/60">Duration</span>
                <span className="font-medium text-foreground">
                  {durationLabel}
                </span>
              </div>
              <div className="flex justify-between gap-4 border-b border-foreground/10 py-2 text-sm">
                <span className="text-foreground/60">Aspect ratios</span>
                <span className="text-right font-medium text-foreground">
                  {ratiosLabel}
                </span>
              </div>
              <div className="flex justify-between gap-4 border-b border-foreground/10 py-2 text-sm">
                <span className="text-foreground/60">Native audio</span>
                <span className="font-medium text-foreground">
                  {model.hasAudioToggle ? 'Supported' : '-'}
                </span>
              </div>
              <div className="flex justify-between gap-4 border-b border-foreground/10 py-2 text-sm sm:border-b-0">
                <span className="text-foreground/60">Reference inputs</span>
                <span className="font-medium text-foreground">
                  {model.maxReferences && model.maxReferences > 0
                    ? `Up to ${model.maxReferences}${model.hasEndFrame ? ' + end frame' : ''}`
                    : '-'}
                </span>
              </div>
              <div className="flex justify-between gap-4 py-2 text-sm">
                <span className="text-foreground/60">Max outputs</span>
                <span className="font-medium text-foreground">
                  {model.maxOutputs ?? '-'}
                </span>
              </div>
            </div>
          </section>
        </div>
      </PageLayout>
    </MarketingEntrance>
  );
}
