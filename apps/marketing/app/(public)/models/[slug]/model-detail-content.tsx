import { getAppSignUpUrl } from '@data/app-links';
import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import type { PublicModelDetail } from '@genfeedai/contracts/interfaces';
import { modelCoverUrl } from '@genfeedai/helpers/media/model-cover/model-cover.helper';
import type { ModelBenchmarkSummary } from '@public/models/[slug]/model-benchmark-loader';
import ModelDetailTabs from '@public/models/[slug]/model-detail-tabs';
import { Badge } from '@ui/primitives/badge';
import { Text } from '@ui/typography/text';
import ButtonTracked from '@web-components/buttons/tracked/ButtonTracked';
import MarketingEntrance from '@web-components/MarketingEntrance';
import PageLayout from '@web-components/PageLayout';
import { ArrowLeft, ArrowRight, Share2 } from 'lucide-react';
import Image from 'next/image';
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
  const coverUrl = modelCoverUrl(model.key);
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
          <div className="flex w-full max-w-md flex-col items-start gap-4 border-l border-border pl-7 sm:pl-10 lg:ml-auto">
            {coverUrl ? (
              <Image
                alt=""
                className="aspect-video w-full rounded-xl object-cover outline-media"
                height={540}
                priority
                src={coverUrl}
                width={960}
              />
            ) : null}
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="secondary">{titleCase(model.category)}</Badge>
              {model.qualityTier ? (
                <Badge variant="outline">
                  {titleCase(model.qualityTier)} quality
                </Badge>
              ) : null}
              {model.isDefault ? <Badge>Default</Badge> : null}
            </div>
            <Text className="block break-all font-mono text-xs text-muted-foreground">
              {model.key}
            </Text>
            <Link
              className="inline-flex items-center gap-2 text-sm font-medium text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
              href="/models"
            >
              <ArrowLeft className="size-4" />
              All models
            </Link>
          </div>
        }
        title={model.label}
      >
        <div className="container mx-auto px-6 pb-20 md:pb-32">
          <ModelDetailTabs benchmark={benchmark} model={model} />
        </div>
      </PageLayout>
    </MarketingEntrance>
  );
}
