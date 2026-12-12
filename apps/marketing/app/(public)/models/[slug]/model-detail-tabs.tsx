'use client';

import type { PublicModelDetail } from '@genfeedai/contracts/interfaces';
import ModelBenchmarkComparisonSection from '@public/models/[slug]/model-benchmark-comparison';
import type { ModelBenchmarkSummary } from '@public/models/[slug]/model-benchmark-loader';
import ModelPricingExplorer, {
  ModelPriceHistorySection,
} from '@public/models/[slug]/model-pricing-explorer';
import ModelSampleOutputsSection from '@public/models/[slug]/model-sample-outputs';
import {
  SegmentedControl,
  type SegmentedControlOption,
} from '@ui/primitives/segmented-control';
import { MetaLine } from '@ui/typography/meta-line';
import { useMemo, useState } from 'react';

type ModelSectionTab = 'pricing' | 'outputs' | 'history' | 'specs';

interface ModelDetailTabsProps {
  benchmark?: ModelBenchmarkSummary | null;
  model: PublicModelDetail;
}

export default function ModelDetailTabs({
  benchmark,
  model,
}: ModelDetailTabsProps) {
  const [activeTab, setActiveTab] = useState<ModelSectionTab>('pricing');

  const durationLabel =
    model.durations.length >= 2
      ? `${Math.min(...model.durations)}–${Math.max(...model.durations)} seconds${model.defaultDuration ? ` (default ${model.defaultDuration}s)` : ''}`
      : model.defaultDuration
        ? `${model.defaultDuration} seconds`
        : '-';

  const sampleOutputs = useMemo(
    () =>
      (model.sampleOutputs ?? []).filter(
        (item) => typeof item.cdnUrl === 'string' && item.cdnUrl.length > 0,
      ),
    [model.sampleOutputs],
  );
  const hasOutputsTab = Boolean(benchmark) || sampleOutputs.length > 0;
  const totalOutputsCount =
    (benchmark?.comparisons.length ?? 0) + sampleOutputs.length;

  const options = useMemo<SegmentedControlOption<ModelSectionTab>[]>(() => {
    const items: SegmentedControlOption<ModelSectionTab>[] = [
      { label: 'Pricing & providers', value: 'pricing' },
    ];
    if (hasOutputsTab) {
      items.push({
        badge: totalOutputsCount > 0 ? String(totalOutputsCount) : undefined,
        label: 'Outputs',
        value: 'outputs',
      });
    }
    if (model.priceHistory.length > 0) {
      items.push({
        badge: String(model.priceHistory.length),
        label: 'Price history',
        value: 'history',
      });
    }
    items.push({ label: 'Specs', value: 'specs' });
    return items;
  }, [hasOutputsTab, model.priceHistory.length, totalOutputsCount]);

  const resolvedTab: ModelSectionTab = options.some(
    (option) => option.value === activeTab,
  )
    ? activeTab
    : 'pricing';

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-foreground/10 pb-4">
        <SegmentedControl
          ariaLabel="Model sections"
          onValueChange={setActiveTab}
          options={options}
          value={resolvedTab}
        />
      </div>

      {resolvedTab === 'pricing' ? (
        <ModelPricingExplorer model={model} />
      ) : null}

      {resolvedTab === 'outputs' ? (
        <div className="space-y-10">
          {benchmark ? (
            <ModelBenchmarkComparisonSection
              benchmark={benchmark}
              model={model}
            />
          ) : null}
          {sampleOutputs.length > 0 ? (
            <ModelSampleOutputsSection
              modelLabel={model.label}
              outputs={sampleOutputs}
            />
          ) : null}
        </div>
      ) : null}

      {resolvedTab === 'history' ? (
        <ModelPriceHistorySection model={model} />
      ) : null}

      {resolvedTab === 'specs' ? (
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
                {model.aspectRatios.length > 0 ? (
                  <MetaLine isInline items={model.aspectRatios} />
                ) : (
                  '-'
                )}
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
      ) : null}
    </div>
  );
}
