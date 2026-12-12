'use client';

import { ButtonVariant } from '@genfeedai/contracts';
import type {
  ModelPriceObservationPoint,
  PublicModelDetail,
  PublicModelProviderOffer,
  ReviewedProviderRate,
} from '@genfeedai/contracts/interfaces';
import { Badge } from '@ui/primitives/badge';
import { Button } from '@ui/primitives/button';
import { Label } from '@ui/primitives/label';
import { SegmentedControl } from '@ui/primitives/segmented-control';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@ui/primitives/select';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@ui/primitives/table';
import { Heading } from '@ui/typography/heading';
import { MetaLine } from '@ui/typography/meta-line';
import { Text } from '@ui/typography/text';
import { useMemo, useState } from 'react';
import { groupRowsByProvider } from './model-provider-groups';

const TRAILING_ZERO_PATTERN = /0$/;
const WORD_SEPARATOR_PATTERN = /[-_]/;

const UNIT_SHORT: Record<string, string> = {
  character: 'char',
  frame: 'frame',
  megapixel: 'MP',
  output: 'output',
  request: 'run',
  second: 's',
};

const SERIES_COLORS = [
  'var(--chart-1, #60a5fa)',
  'var(--chart-2, #34d399)',
  'var(--chart-3, #fbbf24)',
  'var(--chart-4, #a78bfa)',
];

const RANGE_OPTIONS = [
  { label: 'Last 14 days', value: '14' },
  { label: 'Last 30 days', value: '30' },
  { label: 'Last 90 days', value: '90' },
] as const;

function formatUsd(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return '-';
  }
  if (value < 0.01) return `$${value.toFixed(4)}`;
  if (value < 0.1)
    return `$${value.toFixed(3).replace(TRAILING_ZERO_PATTERN, '')}`;
  return `$${value.toFixed(2)}`;
}

function providerLabel(provider: string): string {
  if (provider === 'fal') return 'fal.ai';
  if (provider === 'beatapi') return 'BeatAPI';
  if (provider === 'fliq') return 'Fliq';
  if (provider === 'replicate') return 'Replicate';
  return provider
    .split(WORD_SEPARATOR_PATTERN)
    .filter(Boolean)
    .map((part) => `${part.charAt(0).toUpperCase()}${part.slice(1)}`)
    .join(' ');
}

function formatDateShort(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '-';
  return date.toLocaleDateString('en-US', {
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  });
}

function variantKey(when: Record<string, string | number | boolean>): string {
  const entries = Object.entries(when).sort(([a], [b]) => a.localeCompare(b));
  if (!entries.length) return 'default';
  return entries.map(([key, value]) => `${key}:${String(value)}`).join('|');
}

function variantLabel(when: Record<string, string | number | boolean>): string {
  const entries = Object.entries(when).sort(([a], [b]) => a.localeCompare(b));
  if (!entries.length) return 'Standard';
  if (entries.length === 1 && entries[0]?.[0] === 'resolution') {
    return String(entries[0][1]);
  }
  return entries.map(([key, value]) => `${key}: ${String(value)}`).join(' · ');
}

function matchRateForVariant(
  rates: readonly ReviewedProviderRate[],
  selectedVariant: string,
): ReviewedProviderRate | null {
  if (!rates.length) return null;
  if (selectedVariant === 'all') {
    return rates.reduce((best, candidate) =>
      candidate.unitPriceUsd < best.unitPriceUsd ? candidate : best,
    );
  }
  const exact = rates.find((rate) => variantKey(rate.when) === selectedVariant);
  return exact ?? rates[0] ?? null;
}

interface ModelPricingExplorerProps {
  model: PublicModelDetail;
}

export default function ModelPricingExplorer({
  model,
}: ModelPricingExplorerProps) {
  const variantOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const offer of model.providers) {
      for (const rate of offer.rates) {
        const key = variantKey(rate.when);
        if (!map.has(key)) {
          map.set(key, variantLabel(rate.when));
        }
      }
    }
    return [...map.entries()].map(([value, label]) => ({ label, value }));
  }, [model.providers]);

  const [selectedVariant, setSelectedVariant] = useState<string>(
    () => variantOptions[variantOptions.length - 1]?.value ?? 'all',
  );
  const [rangeDays, setRangeDays] = useState<number>(30);
  const [selectedProvider, setSelectedProvider] = useState<string>(
    () =>
      model.providers.find((offer) => offer.isCheapest)?.provider ??
      model.providers[0]?.provider ??
      '',
  );
  const [hoveredDate, setHoveredDate] = useState<string | null>(null);

  const providerRows = useMemo(() => {
    return model.providers.map((offer) => {
      const matched = matchRateForVariant(offer.rates, selectedVariant);
      const listUsd = matched?.unitPriceUsd ?? offer.minUnitPriceUsd;
      const effectiveUsd =
        listUsd !== null && offer.isPromotionActive && offer.promoDiscountPct
          ? listUsd * (1 - offer.promoDiscountPct / 100)
          : listUsd;
      const unit = matched?.unit ?? offer.billingUnit ?? 'output';
      return {
        effectiveUsd,
        listUsd,
        offer,
        unit,
        unitShort: UNIT_SHORT[unit] ?? unit,
      };
    });
  }, [model.providers, selectedVariant]);

  const providerGroups = useMemo(
    () =>
      groupRowsByProvider(providerRows).map((group) => {
        const liveRows = group.rows.filter((row) => row.offer.isActive);
        const pricedRows = (liveRows.length > 0 ? liveRows : group.rows).filter(
          (row) => row.effectiveUsd !== null,
        );
        const unit = (liveRows[0] ?? group.rows[0])?.unit;
        const comparable = pricedRows.filter((row) => row.unit === unit);
        const bestRow =
          comparable.reduce<(typeof comparable)[number] | null>(
            (best, row) =>
              !best ||
              (row.effectiveUsd ?? Infinity) < (best.effectiveUsd ?? Infinity)
                ? row
                : best,
            null,
          ) ?? group.rows[0];
        const prices = new Set(comparable.map((row) => row.effectiveUsd));
        return {
          ...group,
          bestRow,
          hasPriceSpread: prices.size > 1,
          isActive: liveRows.length > 0,
          isCheapest: group.rows.some((row) => row.offer.isCheapest),
        };
      }),
    [providerRows],
  );

  const activeRows = providerRows.filter((row) => row.offer.isActive);
  // Prices in different billing units (per output, per second) never compare.
  const comparisonUnit = (
    activeRows.find((row) => row.offer.isPrimary) ?? activeRows[0]
  )?.unit;
  const comparableRows = activeRows.filter(
    (row) => row.unit === comparisonUnit,
  );
  const lowestEffective = comparableRows.reduce<number | null>((min, row) => {
    if (row.effectiveUsd === null) return min;
    return min === null ? row.effectiveUsd : Math.min(min, row.effectiveUsd);
  }, null);
  const highestEffective = comparableRows.reduce<number | null>((max, row) => {
    if (row.effectiveUsd === null) return max;
    return max === null ? row.effectiveUsd : Math.max(max, row.effectiveUsd);
  }, null);
  const cheapestRow = comparableRows.reduce<
    (typeof comparableRows)[number] | null
  >((best, row) => {
    if (row.effectiveUsd === null) return best;
    if (!best || best.effectiveUsd === null) return row;
    return row.effectiveUsd < best.effectiveUsd ? row : best;
  }, null);
  const spreadSavingsPct =
    lowestEffective !== null &&
    highestEffective !== null &&
    highestEffective > lowestEffective
      ? Math.round(
          ((highestEffective - lowestEffective) / highestEffective) * 100,
        )
      : 0;
  const primaryUnitShort =
    activeRows[0]?.unitShort ??
    providerRows[0]?.unitShort ??
    (model.pricingType === 'per-second' ? 's' : 'output');
  const promoOffer = model.providers.find((offer) => offer.isPromotionActive);

  // Build daily/event series across providers within rangeDays
  const chartData = useMemo(() => {
    const cutoff = Date.now() - rangeDays * 24 * 60 * 60 * 1000;
    const filtered = model.priceHistory.filter(
      (point) => Date.parse(point.observedAt) >= cutoff,
    );
    const source = filtered.length > 0 ? filtered : model.priceHistory;
    const byDate = new Map<
      string,
      {
        date: string;
        isPromo: boolean;
        label: string;
        providers: Record<string, number>;
      }
    >();

    for (const point of source) {
      const dayKey = point.observedAt.slice(0, 10);
      const matched = matchRateForVariant(point.rates, selectedVariant);
      const value = matched?.unitPriceUsd ?? point.minUnitPriceUsd;
      if (value === null) continue;
      const bucket = byDate.get(dayKey) ?? {
        date: dayKey,
        isPromo: false,
        label: formatDateShort(point.observedAt),
        providers: {},
      };
      bucket.providers[point.provider] = value;
      if (point.isPromotion) bucket.isPromo = true;
      byDate.set(dayKey, bucket);
    }

    const dates = [...byDate.values()].sort((a, b) =>
      a.date.localeCompare(b.date),
    );
    const providerKeys = [
      ...new Set(dates.flatMap((bucket) => Object.keys(bucket.providers))),
    ];
    return { dates, providerKeys };
  }, [model.priceHistory, rangeDays, selectedVariant]);

  const selectedGroup =
    providerGroups.find((group) => group.provider === selectedProvider) ??
    providerGroups[0] ??
    null;

  const allValues = chartData.dates.flatMap((day) =>
    Object.values(day.providers),
  );
  const maxVal = Math.max(...allValues, highestEffective ?? 0.05) * 1.15;

  const xPct = (index: number) =>
    chartData.dates.length <= 1
      ? 50
      : (index / (chartData.dates.length - 1)) * 100;
  const yPct = (value: number) =>
    Math.max(0, Math.min(100, (1 - value / maxVal) * 100));

  const yTicks = [4, 3, 2, 1, 0].map((step) => ({
    pct: ((4 - step) / 4) * 100,
    step,
    value: (maxVal / 4) * step,
  }));

  const hoveredBucket = hoveredDate
    ? (chartData.dates.find((bucket) => bucket.date === hoveredDate) ?? null)
    : null;

  return (
    <div className="space-y-8">
      {/* Controls row */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-4">
        <div className="flex flex-wrap items-center gap-4">
          {variantOptions.length > 0 ? (
            <div className="inline-flex items-center gap-2.5">
              <Label
                className="text-xs font-normal text-muted-foreground"
                htmlFor="model-pricing-tier"
              >
                Tier
              </Label>
              <Select
                onValueChange={setSelectedVariant}
                value={selectedVariant}
              >
                <SelectTrigger
                  aria-label="Select pricing tier"
                  className="h-8 w-auto min-w-[96px] gap-2 text-xs"
                  id="model-pricing-tier"
                >
                  <SelectValue placeholder="Tier" />
                </SelectTrigger>
                <SelectContent>
                  {variantOptions.map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          ) : null}
          <MetaLine
            items={[
              <>
                {activeRows.length}
                {' active'} {activeRows.length === 1 ? 'offer' : 'offers'}
              </>,
              promoOffer ? '1 active promotion' : null,
            ]}
          />
        </div>

        <div className="inline-flex items-center gap-2.5">
          <Label
            className="text-xs font-normal text-muted-foreground"
            htmlFor="model-pricing-range"
          >
            Range
          </Label>
          <Select
            onValueChange={(value) => setRangeDays(Number(value))}
            value={String(rangeDays)}
          >
            <SelectTrigger
              aria-label="Select history range"
              className="h-8 w-auto min-w-[132px] gap-2 text-xs"
              id="model-pricing-range"
            >
              <SelectValue placeholder="Range" />
            </SelectTrigger>
            <SelectContent>
              {RANGE_OPTIONS.map((option) => (
                <SelectItem key={option.value} value={option.value}>
                  {option.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      {/* 4 flat summary stat cards */}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <div className="rounded-lg border border-border bg-gray-100 p-4">
          <Text as="div" variant="eyebrow">
            Best provider rate
          </Text>
          <div className="mt-1.5 text-2xl font-semibold tabular-nums text-foreground">
            {lowestEffective !== null
              ? `${formatUsd(lowestEffective)}/${primaryUnitShort}`
              : '-'}
          </div>
          <div className="mt-1 text-xs text-muted-foreground">
            {cheapestRow ? (
              <MetaLine
                isInline
                items={
                  promoOffer?.id === cheapestRow.offer.id
                    ? [
                        `${providerLabel(cheapestRow.offer.provider)} promo active`,
                      ]
                    : [
                        providerLabel(cheapestRow.offer.provider),
                        'lowest verified',
                      ]
                }
              />
            ) : (
              'Verified provider rate'
            )}
          </div>
        </div>

        <div className="rounded-lg border border-border bg-gray-100 p-4">
          <Text as="div" variant="eyebrow">
            Provider spread
          </Text>
          <div className="mt-1.5 text-2xl font-semibold tabular-nums text-foreground">
            {lowestEffective !== null && highestEffective !== null
              ? spreadSavingsPct > 0
                ? `${formatUsd(lowestEffective)}–${formatUsd(highestEffective)}`
                : `${formatUsd(lowestEffective)}/${primaryUnitShort}`
              : '-'}
          </div>
          <div className="mt-1 text-xs text-muted-foreground">
            {spreadSavingsPct > 0 && cheapestRow
              ? `Save ${spreadSavingsPct}% via ${providerLabel(cheapestRow.offer.provider)}`
              : new Set(activeRows.map((row) => row.offer.provider)).size > 1
                ? 'Matched across live providers'
                : 'Single active provider'}
          </div>
        </div>

        <div className="rounded-lg border border-border bg-gray-100 p-4">
          <Text as="div" variant="eyebrow">
            Live providers
          </Text>
          <div className="mt-1.5 text-2xl font-semibold tabular-nums text-foreground">
            {new Set(activeRows.map((row) => row.offer.provider)).size}
          </div>
          <div className="mt-1 text-xs text-muted-foreground">
            {activeRows.length > 0 ? (
              <MetaLine
                isInline
                items={[
                  ...new Set(
                    activeRows.map((row) => providerLabel(row.offer.provider)),
                  ),
                ]}
              />
            ) : (
              providerLabel(model.provider)
            )}
          </div>
        </div>

        <div className="rounded-lg border border-border bg-gray-100 p-4">
          <Text as="div" variant="eyebrow">
            Promo &amp; sync status
          </Text>
          <div className="mt-1.5 text-2xl font-semibold text-foreground">
            {promoOffer
              ? `-${Math.round(promoOffer.promoDiscountPct ?? 0)}%`
              : 'Verified'}
          </div>
          <div className="mt-1 text-xs text-muted-foreground">
            {promoOffer?.promoEndsAt
              ? `Ends ${formatDateShort(promoOffer.promoEndsAt)}`
              : `${model.priceHistory.length} recorded ${model.priceHistory.length === 1 ? 'snapshot' : 'snapshots'}`}
          </div>
        </div>
      </div>

      {/* Price Variation Chart */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <Heading as="h2" size="md">
            Price variation
          </Heading>
          <MetaLine
            items={[
              <>
                {'USD per '}
                {primaryUnitShort}
              </>,
              'Verified provider rates',
            ]}
          />
        </div>

        <div className="rounded-lg border border-border bg-gray-100 p-4">
          <div className="mb-4 flex flex-wrap gap-4 text-xs text-muted-foreground">
            {chartData.providerKeys.map((provider, index) => (
              <span className="inline-flex items-center gap-2" key={provider}>
                <span
                  aria-hidden="true"
                  className="inline-block size-2 shrink-0 rounded-full"
                  style={{
                    backgroundColor:
                      SERIES_COLORS[index % SERIES_COLORS.length],
                  }}
                />
                {providerLabel(provider)}
              </span>
            ))}
          </div>

          <div
            aria-label="Model price variation chart"
            className="relative"
            role="img"
          >
            <div className="flex items-stretch gap-3">
              {/* Crisp non-scaled Y-axis labels */}
              <div className="relative h-[184px] w-14 shrink-0">
                {yTicks.map((tick) => (
                  <span
                    className="absolute right-0 -translate-y-1/2 text-2xs tabular-nums text-muted-foreground"
                    key={tick.step}
                    style={{ top: `${tick.pct}%` }}
                  >
                    {formatUsd(tick.value)}
                  </span>
                ))}
              </div>

              {/* Plot canvas */}
              <div className="relative h-[184px] flex-1">
                {yTicks.map((tick) => (
                  <div
                    className="pointer-events-none absolute inset-x-0 border-t border-border"
                    key={tick.step}
                    style={{ top: `${tick.pct}%` }}
                  />
                ))}

                {/* Connecting lines only when 2+ snapshots exist */}
                <svg
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 h-full w-full overflow-visible"
                  preserveAspectRatio="none"
                  viewBox="0 0 100 100"
                >
                  {chartData.providerKeys.map((provider, providerIndex) => {
                    const color =
                      SERIES_COLORS[providerIndex % SERIES_COLORS.length];
                    const points = chartData.dates
                      .map((bucket, index) => ({
                        date: bucket.date,
                        index,
                        value: bucket.providers[provider],
                      }))
                      .filter(
                        (
                          point,
                        ): point is {
                          date: string;
                          index: number;
                          value: number;
                        } => point.value !== undefined,
                      );

                    if (points.length <= 1) return null;

                    return (
                      <path
                        d={points
                          .map(
                            (point, i) =>
                              `${i === 0 ? 'M' : 'L'}${xPct(point.index).toFixed(2)},${yPct(point.value).toFixed(2)}`,
                          )
                          .join(' ')}
                        fill="none"
                        key={provider}
                        stroke={color}
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        strokeWidth={2}
                        vectorEffect="non-scaling-stroke"
                      />
                    );
                  })}
                </svg>

                {/* Hover vertical hairline */}
                {hoveredBucket ? (
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-y-0 border-l border-border-strong"
                    style={{
                      left: `${xPct(chartData.dates.indexOf(hoveredBucket))}%`,
                    }}
                  />
                ) : null}

                {/* True circular dots (never aspect-ratio stretched) */}
                {chartData.providerKeys.map((provider, providerIndex) => {
                  const color =
                    SERIES_COLORS[providerIndex % SERIES_COLORS.length];
                  return chartData.dates.map((bucket, index) => {
                    const value = bucket.providers[provider];
                    if (value === undefined) return null;
                    const isHovered = hoveredDate === bucket.date;
                    return (
                      <span
                        aria-hidden="true"
                        className={`pointer-events-none absolute size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full ring-2 ring-background transition-transform ${
                          isHovered ? 'scale-125' : ''
                        }`}
                        data-chart-dot={provider}
                        key={`${provider}-${bucket.date}`}
                        style={{
                          backgroundColor: color,
                          left: `${xPct(index)}%`,
                          top: `${yPct(value)}%`,
                        }}
                      />
                    );
                  });
                })}

                {/* Accessible hover/focus columns */}
                {chartData.dates.length > 0 ? (
                  <div className="absolute inset-0 flex">
                    {chartData.dates.map((bucket) => (
                      <Button
                        aria-label={`${bucket.label} pricing snapshot`}
                        className="h-full flex-1 cursor-crosshair"
                        key={`hit-${bucket.date}`}
                        onBlur={() => setHoveredDate(null)}
                        onFocus={() => setHoveredDate(bucket.date)}
                        onMouseEnter={() => setHoveredDate(bucket.date)}
                        onMouseLeave={() => setHoveredDate(null)}
                        type="button"
                        variant={ButtonVariant.UNSTYLED}
                      />
                    ))}
                  </div>
                ) : null}

                {hoveredBucket ? (
                  <output className="pointer-events-none absolute right-2 top-2 block rounded-md border border-border bg-background/90 px-3 py-2 text-xs shadow-sm">
                    <div className="font-semibold text-foreground">
                      <MetaLine
                        isInline
                        items={[
                          hoveredBucket.label,
                          hoveredBucket.isPromo ? 'Promo' : null,
                        ]}
                      />
                    </div>
                    {Object.entries(hoveredBucket.providers).map(
                      ([provider, value]) => (
                        <div
                          className="mt-0.5 flex justify-between gap-4 tabular-nums"
                          key={provider}
                        >
                          <span className="text-muted-foreground">
                            {providerLabel(provider)}
                          </span>
                          <span className="font-medium text-foreground">
                            {formatUsd(value)}/{primaryUnitShort}
                          </span>
                        </div>
                      ),
                    )}
                  </output>
                ) : null}
              </div>
            </div>

            {/* Crisp non-scaled X-axis labels */}
            {chartData.dates.length > 0 ? (
              <div className="relative mt-3 h-4 pl-[68px]">
                <div className="relative h-full w-full">
                  {chartData.dates.map((bucket, index) => (
                    <span
                      className="absolute -translate-x-1/2 whitespace-nowrap text-2xs tabular-nums text-muted-foreground"
                      key={bucket.date}
                      style={{ left: `${xPct(index)}%` }}
                    >
                      {bucket.label}
                    </span>
                  ))}
                </div>
              </div>
            ) : null}
          </div>
        </div>
      </section>

      {/* Providers serving this model */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <Heading as="h2" size="md">
            Providers serving this model
          </Heading>
          <MetaLine
            items={[
              'Cheapest compatible verified offer wins',
              'Automatic failover',
            ]}
          />
        </div>

        {providerGroups.length > 1 ? (
          <SegmentedControl
            ariaLabel="Provider"
            onValueChange={setSelectedProvider}
            options={providerGroups.map((group) => ({
              label: providerLabel(group.provider),
              value: group.provider,
            }))}
            value={selectedGroup?.provider}
          />
        ) : null}

        <div className="overflow-hidden rounded-lg border border-border">
          <Table size="md">
            <TableHeader>
              <TableRow>
                <TableHead>Provider</TableHead>
                <TableHead>Endpoint</TableHead>
                <TableHead>List price</TableHead>
                <TableHead>Effective</TableHead>
                <TableHead>Routing</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {providerGroups.map((group) => {
                const { bestRow } = group;
                const isSelected = selectedGroup?.provider === group.provider;
                const effectiveUsd = bestRow?.effectiveUsd ?? null;
                const listUsd = bestRow?.listUsd ?? null;
                const unitShort = bestRow?.unitShort ?? primaryUnitShort;
                const promoRow = group.rows.find(
                  (row) =>
                    row.offer.isPromotionActive && row.offer.promoDiscountPct,
                );
                const pricePrefix = group.hasPriceSpread ? 'from ' : '';
                return (
                  <TableRow
                    data-state={isSelected ? 'selected' : undefined}
                    key={group.provider}
                  >
                    <TableCell>
                      <span className="font-medium">
                        {providerLabel(group.provider)}
                      </span>
                    </TableCell>
                    <TableCell tone="muted">
                      <ul className="space-y-1">
                        {group.rows.map((row) => (
                          <li className="font-mono" key={row.offer.id}>
                            {row.offer.endpoint}
                            {group.hasPriceSpread &&
                            row.effectiveUsd !== null ? (
                              <span className="ml-2 tabular-nums text-muted-foreground">
                                {formatUsd(row.effectiveUsd)}/{row.unitShort}
                              </span>
                            ) : null}
                          </li>
                        ))}
                      </ul>
                    </TableCell>
                    <TableCell className="tabular-nums" tone="muted">
                      {listUsd !== null
                        ? `${pricePrefix}${formatUsd(listUsd)}/${unitShort}`
                        : '-'}
                    </TableCell>
                    <TableCell className="tabular-nums">
                      {effectiveUsd !== null
                        ? `${pricePrefix}${formatUsd(effectiveUsd)}/${unitShort}`
                        : '-'}
                      {promoRow?.offer.promoDiscountPct ? (
                        <Badge className="ml-2" variant="secondary">
                          -{Math.round(promoRow.offer.promoDiscountPct)}% promo
                        </Badge>
                      ) : null}
                    </TableCell>
                    <TableCell>
                      {group.isActive ? (
                        <Badge
                          variant={group.isCheapest ? 'default' : 'secondary'}
                        >
                          {group.isCheapest ? (
                            <MetaLine isInline items={['Active', 'Cheapest']} />
                          ) : (
                            'Fallback'
                          )}
                        </Badge>
                      ) : (
                        <Badge variant="outline">Inactive</Badge>
                      )}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>

        {selectedGroup ? (
          <ProviderInspectorCard
            offers={selectedGroup.rows.map((row) => row.offer)}
            unitShort={selectedGroup.bestRow?.unitShort ?? primaryUnitShort}
          />
        ) : null}
      </section>
    </div>
  );
}

export function ModelPriceHistorySection({ model }: ModelPricingExplorerProps) {
  const primaryUnitShort =
    UNIT_SHORT[model.providers[0]?.billingUnit ?? ''] ??
    (model.pricingType === 'per-second' ? 's' : 'output');

  const recentEvents: ModelPriceObservationPoint[] = useMemo(
    () =>
      [...model.priceHistory]
        .sort((a, b) => Date.parse(b.observedAt) - Date.parse(a.observedAt))
        .slice(0, 20),
    [model.priceHistory],
  );

  if (recentEvents.length === 0) {
    return null;
  }

  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <Heading as="h2" size="md">
          Detected price &amp; promotion history
        </Heading>
        <span className="text-xs text-muted-foreground">
          Recorded from scheduled provider contract syncs
        </span>
      </div>

      <div className="overflow-hidden rounded-lg border border-border">
        <Table size="md">
          <TableHeader>
            <TableRow>
              <TableHead>Date</TableHead>
              <TableHead>Provider</TableHead>
              <TableHead>Event</TableHead>
              <TableHead>Observed range</TableHead>
              <TableHead>Status</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {recentEvents.map((event) => {
              const unitShort =
                UNIT_SHORT[event.billingUnit ?? ''] ??
                event.billingUnit ??
                primaryUnitShort;
              const rangeStr =
                event.minUnitPriceUsd !== null && event.maxUnitPriceUsd !== null
                  ? Math.abs(event.maxUnitPriceUsd - event.minUnitPriceUsd) <
                    1e-6
                    ? `${formatUsd(event.minUnitPriceUsd)}/${unitShort}`
                    : `${formatUsd(event.minUnitPriceUsd)}–${formatUsd(event.maxUnitPriceUsd)}/${unitShort}`
                  : '-';
              return (
                <TableRow key={event.id}>
                  <TableCell className="tabular-nums" tone="muted">
                    {formatDateShort(event.observedAt)}
                  </TableCell>
                  <TableCell>
                    <span className="font-medium">
                      {providerLabel(event.provider)}
                    </span>
                  </TableCell>
                  <TableCell tone="muted">
                    {event.eventType === 'PROMO_DETECTED'
                      ? `Promotion detected${event.promoDiscountPct ? ` (-${Math.round(event.promoDiscountPct)}%)` : ''}`
                      : event.eventType === 'PRICE_CHANGED'
                        ? 'Provider rate updated'
                        : event.eventType === 'SEEDED'
                          ? 'Added to Genfeed catalog'
                          : 'Contract & rate verified'}
                  </TableCell>
                  <TableCell className="tabular-nums">{rangeStr}</TableCell>
                  <TableCell>
                    <Badge
                      variant={event.isPromotion ? 'default' : 'secondary'}
                    >
                      {event.isPromotion ? 'Promo' : 'Verified'}
                    </Badge>
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </div>
    </section>
  );
}

function ProviderInspectorCard({
  offers,
  unitShort,
}: {
  offers: PublicModelProviderOffer[];
  unitShort: string;
}) {
  const provider = offers[0]?.provider ?? '';
  // One entry per pricing tier; across endpoints keep the lowest rate.
  const tiers = new Map<string, { label: string; unitPriceUsd: number }>();
  for (const offer of offers) {
    for (const rate of offer.rates) {
      const key = variantKey(rate.when);
      const current = tiers.get(key);
      if (!current || rate.unitPriceUsd < current.unitPriceUsd) {
        tiers.set(key, {
          label: variantLabel(rate.when),
          unitPriceUsd: rate.unitPriceUsd,
        });
      }
    }
  }
  const verifiedAt = offers
    .map((offer) => offer.verifiedAt)
    .filter((value): value is string => Boolean(value))
    .sort()
    .at(-1);
  const sources = offers.filter((offer) => offer.sourceUrl);

  return (
    <div className="grid gap-4 rounded-lg border border-border bg-gray-100 p-4 sm:grid-cols-3">
      <div>
        <Text as="div" variant="eyebrow">
          Selected provider
        </Text>
        <div className="mt-1 text-sm font-medium text-foreground">
          {providerLabel(provider)}
        </div>
        {offers.map((offer) => (
          <div
            className="mt-0.5 font-mono text-xs text-muted-foreground"
            key={offer.id}
          >
            {offer.endpoint}
          </div>
        ))}
      </div>

      <div>
        <Text as="div" variant="eyebrow">
          Verified tiers
        </Text>
        <div className="mt-1 text-xs text-foreground">
          {tiers.size > 0 ? (
            <MetaLine
              isInline
              items={[...tiers.values()]
                .slice(0, 4)
                .map(
                  (tier) =>
                    `${tier.label}: ${formatUsd(tier.unitPriceUsd)}/${unitShort}`,
                )}
            />
          ) : (
            '-'
          )}
        </div>
      </div>

      <div>
        <Text as="div" variant="eyebrow">
          Verification &amp; source
        </Text>
        <MetaLine
          as="div"
          className="mt-1"
          color="default"
          items={[
            verifiedAt ? `Verified ${formatDateShort(verifiedAt)}` : '-',
            ...sources.map((offer) => (
              <a
                className="underline underline-offset-4 hover:text-foreground"
                href={offer.sourceUrl ?? undefined}
                key={offer.id}
                rel="noreferrer"
                target="_blank"
              >
                {sources.length > 1
                  ? `Provider page (${offer.endpoint.split('/').at(-1)})`
                  : 'Provider page'}
              </a>
            )),
          ]}
        />
      </div>
    </div>
  );
}
