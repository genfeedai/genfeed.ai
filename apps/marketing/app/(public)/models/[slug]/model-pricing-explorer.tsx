'use client';

import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import type {
  ModelPriceObservationPoint,
  PublicModelDetail,
  PublicModelProviderOffer,
  ReviewedProviderRate,
} from '@genfeedai/contracts/interfaces';
import { Badge } from '@ui/primitives/badge';
import { Button } from '@ui/primitives/button';
import { useMemo, useState } from 'react';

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
  if (provider === 'kie') return 'Kie.ai';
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
  const [selectedProviderId, setSelectedProviderId] = useState<string>(
    () =>
      model.providers.find((offer) => offer.isCheapest)?.id ??
      model.providers[0]?.id ??
      '',
  );
  const [hoveredDate, setHoveredDate] = useState<string | null>(null);

  const margin = model.marginMultiplier || 1.5;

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

  const activeRows = providerRows.filter((row) => row.offer.isActive);
  const lowestList = activeRows.reduce<number | null>((min, row) => {
    if (row.listUsd === null) return min;
    return min === null ? row.listUsd : Math.min(min, row.listUsd);
  }, null);
  const lowestEffective = activeRows.reduce<number | null>((min, row) => {
    if (row.effectiveUsd === null) return min;
    return min === null ? row.effectiveUsd : Math.min(min, row.effectiveUsd);
  }, null);
  const primaryUnitShort =
    activeRows[0]?.unitShort ??
    providerRows[0]?.unitShort ??
    (model.pricingType === 'per-second' ? 's' : 'output');
  const sellUsd = lowestList !== null ? lowestList * margin : null;
  const sellCredits =
    sellUsd !== null
      ? Math.ceil(Number((sellUsd / 0.01).toFixed(6)))
      : (model.costPerUnit ?? model.cost);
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

  const selectedRow =
    providerRows.find((row) => row.offer.id === selectedProviderId) ??
    providerRows[0] ??
    null;

  const recentEvents: ModelPriceObservationPoint[] = useMemo(
    () =>
      [...model.priceHistory]
        .sort((a, b) => Date.parse(b.observedAt) - Date.parse(a.observedAt))
        .slice(0, 10),
    [model.priceHistory],
  );

  // SVG chart coordinates (fixed 220px height)
  const W = 680;
  const H = 220;
  const pad = { b: 28, l: 54, r: 16, t: 16 };
  const plotW = W - pad.l - pad.r;
  const plotH = H - pad.t - pad.b;

  const allValues = chartData.dates.flatMap((day) => {
    const providerVals = Object.values(day.providers);
    const maxProv = providerVals.length ? Math.max(...providerVals) : 0;
    return [...providerVals, maxProv * margin];
  });
  const maxVal = Math.max(...allValues, sellUsd ?? 0.05) * 1.15;

  const xPos = (index: number) =>
    chartData.dates.length <= 1
      ? pad.l + plotW / 2
      : pad.l + (index / (chartData.dates.length - 1)) * plotW;
  const yPos = (value: number) => pad.t + plotH - (value / maxVal) * plotH;

  const hoveredBucket = hoveredDate
    ? (chartData.dates.find((bucket) => bucket.date === hoveredDate) ?? null)
    : null;

  return (
    <div className="space-y-8">
      {/* Controls row (dropdowns only, no pill filters) */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-foreground/10 pb-4">
        <div className="flex flex-wrap items-center gap-4">
          {variantOptions.length > 0 ? (
            <label className="inline-flex items-center gap-2 text-xs text-foreground/70">
              <span>Tier</span>
              <select
                aria-label="Select pricing tier"
                className="rounded-md border border-foreground/10 bg-background px-2.5 py-1.5 text-xs font-medium text-foreground"
                onChange={(event) => setSelectedVariant(event.target.value)}
                value={selectedVariant}
              >
                {variantOptions.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          <span className="text-xs text-foreground/60">
            {activeRows.length} active{' '}
            {activeRows.length === 1 ? 'offer' : 'offers'}
            {promoOffer ? ' · 1 active promotion' : ''}
          </span>
        </div>

        <label className="inline-flex items-center gap-2 text-xs text-foreground/70">
          <span>Range</span>
          <select
            aria-label="Select history range"
            className="rounded-md border border-foreground/10 bg-background px-2.5 py-1.5 text-xs font-medium text-foreground"
            onChange={(event) => setRangeDays(Number(event.target.value))}
            value={rangeDays}
          >
            <option value={14}>Last 14 days</option>
            <option value={30}>Last 30 days</option>
            <option value={90}>Last 90 days</option>
          </select>
        </label>
      </div>

      {/* 4 flat summary stat cards (no card headers, no nested cards) */}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <div className="rounded-lg border border-foreground/10 bg-foreground/5 p-4">
          <div className="text-2xs font-medium uppercase tracking-label text-foreground/60">
            Genfeed price
          </div>
          <div className="mt-1.5 text-2xl font-semibold tabular-nums text-foreground">
            {sellCredits} cr/{primaryUnitShort}
          </div>
          <div className="mt-1 text-xs text-foreground/60">
            {sellUsd !== null
              ? `${formatUsd(sellUsd)}/${primaryUnitShort} (${margin}x list)`
              : `${model.cost} credits base`}
          </div>
        </div>

        <div className="rounded-lg border border-foreground/10 bg-foreground/5 p-4">
          <div className="text-2xs font-medium uppercase tracking-label text-foreground/60">
            Best provider rate
          </div>
          <div className="mt-1.5 text-2xl font-semibold tabular-nums text-foreground">
            {lowestEffective !== null
              ? `${formatUsd(lowestEffective)}/${primaryUnitShort}`
              : '-'}
          </div>
          <div className="mt-1 text-xs text-foreground/60">
            {promoOffer
              ? `${providerLabel(promoOffer.provider)} promo active`
              : 'Auto-routed to cheapest offer'}
          </div>
        </div>

        <div className="rounded-lg border border-foreground/10 bg-foreground/5 p-4">
          <div className="text-2xs font-medium uppercase tracking-label text-foreground/60">
            Live providers
          </div>
          <div className="mt-1.5 text-2xl font-semibold tabular-nums text-foreground">
            {new Set(activeRows.map((row) => row.offer.provider)).size}
          </div>
          <div className="mt-1 text-xs text-foreground/60">
            {[
              ...new Set(
                activeRows.map((row) => providerLabel(row.offer.provider)),
              ),
            ].join(' · ') || providerLabel(model.provider)}
          </div>
        </div>

        <div className="rounded-lg border border-foreground/10 bg-foreground/5 p-4">
          <div className="text-2xs font-medium uppercase tracking-label text-foreground/60">
            Promo &amp; sync status
          </div>
          <div className="mt-1.5 text-2xl font-semibold text-foreground">
            {promoOffer
              ? `-${Math.round(promoOffer.promoDiscountPct ?? 0)}%`
              : 'Verified'}
          </div>
          <div className="mt-1 text-xs text-foreground/60">
            {promoOffer?.promoEndsAt
              ? `Ends ${formatDateShort(promoOffer.promoEndsAt)}`
              : `${model.priceHistory.length} recorded ${model.priceHistory.length === 1 ? 'snapshot' : 'snapshots'}`}
          </div>
        </div>
      </div>

      {/* Price Variation Chart */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-base font-semibold text-foreground">
            Price variation
          </h2>
          <span className="text-xs text-foreground/60">
            USD per {primaryUnitShort} · Genfeed customer sell price vs provider
            rates
          </span>
        </div>

        <div className="rounded-lg border border-foreground/10 bg-foreground/5 p-4">
          <div className="mb-3 flex flex-wrap gap-4 text-xs text-foreground/70">
            <span className="inline-flex items-center gap-2">
              <span
                className="inline-block h-0.5 w-3 rounded"
                style={{ backgroundColor: SERIES_COLORS[0] }}
              />
              Genfeed customer price ({margin}x)
            </span>
            {chartData.providerKeys.map((provider, index) => (
              <span className="inline-flex items-center gap-2" key={provider}>
                <span
                  className="inline-block h-0.5 w-3 rounded"
                  style={{
                    backgroundColor:
                      SERIES_COLORS[(index + 1) % SERIES_COLORS.length],
                  }}
                />
                {providerLabel(provider)}
              </span>
            ))}
          </div>

          <div className="relative h-[220px] w-full">
            <svg
              aria-label="Model price variation chart"
              className="h-[220px] w-full overflow-visible"
              preserveAspectRatio="none"
              role="img"
              viewBox={`0 0 ${W} ${H}`}
            >
              {[0, 1, 2, 3, 4].map((step) => {
                const value = (maxVal / 4) * step;
                const y = yPos(value);
                return (
                  <g key={step}>
                    <line
                      stroke="currentColor"
                      strokeOpacity={0.12}
                      strokeWidth={1}
                      x1={pad.l}
                      x2={W - pad.r}
                      y1={y}
                      y2={y}
                    />
                    <text
                      fill="currentColor"
                      fillOpacity={0.55}
                      fontSize={10.5}
                      textAnchor="end"
                      x={pad.l - 8}
                      y={y + 3.5}
                    >
                      {formatUsd(value)}
                    </text>
                  </g>
                );
              })}

              {chartData.dates.map((bucket, index) => (
                <text
                  fill="currentColor"
                  fillOpacity={0.6}
                  fontSize={10.5}
                  key={bucket.date}
                  textAnchor="middle"
                  x={xPos(index)}
                  y={H - 8}
                >
                  {bucket.label}
                </text>
              ))}

              {/* Genfeed customer sell line */}
              {chartData.dates.length > 0 ? (
                <>
                  {chartData.dates.length > 1 ? (
                    <path
                      d={chartData.dates
                        .map((bucket, index) => {
                          const vals = Object.values(bucket.providers);
                          const base = vals.length
                            ? Math.min(...vals)
                            : (lowestList ?? 0);
                          return `${index === 0 ? 'M' : 'L'}${xPos(index).toFixed(1)},${yPos(base * margin).toFixed(1)}`;
                        })
                        .join(' ')}
                      fill="none"
                      stroke={SERIES_COLORS[0]}
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      strokeWidth={2.2}
                    />
                  ) : null}
                  {chartData.dates.map((bucket, index) => {
                    const vals = Object.values(bucket.providers);
                    const base = vals.length
                      ? Math.min(...vals)
                      : (lowestList ?? 0);
                    return (
                      <circle
                        cx={xPos(index)}
                        cy={yPos(base * margin)}
                        fill="var(--background, #0b0c0d)"
                        key={`sell-${bucket.date}`}
                        r={3.5}
                        stroke={SERIES_COLORS[0]}
                        strokeWidth={2}
                      />
                    );
                  })}
                </>
              ) : null}

              {/* Provider lines */}
              {chartData.providerKeys.map((provider, providerIndex) => {
                const color =
                  SERIES_COLORS[(providerIndex + 1) % SERIES_COLORS.length];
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

                return (
                  <g key={provider}>
                    {points.length > 1 ? (
                      <path
                        d={points
                          .map(
                            (point, i) =>
                              `${i === 0 ? 'M' : 'L'}${xPos(point.index).toFixed(1)},${yPos(point.value).toFixed(1)}`,
                          )
                          .join(' ')}
                        fill="none"
                        stroke={color}
                        strokeDasharray={providerIndex > 0 ? '5 3' : undefined}
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        strokeWidth={2}
                      />
                    ) : null}
                    {points.map((point) => (
                      <circle
                        cx={xPos(point.index)}
                        cy={yPos(point.value)}
                        fill="var(--background, #0b0c0d)"
                        key={`${provider}-${point.date}`}
                        r={3.5}
                        stroke={color}
                        strokeWidth={2}
                      />
                    ))}
                  </g>
                );
              })}
            </svg>

            {chartData.dates.length > 0 ? (
              <div className="absolute inset-0 flex pl-[8%] pr-[2.5%]">
                {chartData.dates.map((bucket) => (
                  <button
                    aria-label={`${bucket.label} pricing snapshot`}
                    className="h-full flex-1 cursor-crosshair bg-transparent focus:outline-none"
                    key={`hit-${bucket.date}`}
                    onBlur={() => setHoveredDate(null)}
                    onFocus={() => setHoveredDate(bucket.date)}
                    onMouseEnter={() => setHoveredDate(bucket.date)}
                    onMouseLeave={() => setHoveredDate(null)}
                    type="button"
                  />
                ))}
              </div>
            ) : null}

            {hoveredBucket ? (
              <output className="pointer-events-none absolute right-3 top-2 block rounded-md border border-foreground/10 bg-background/90 px-3 py-2 text-xs shadow-sm">
                <div className="font-semibold text-foreground">
                  {hoveredBucket.label}
                  {hoveredBucket.isPromo ? ' · Promo' : ''}
                </div>
                {Object.entries(hoveredBucket.providers).map(
                  ([provider, value]) => (
                    <div
                      className="mt-0.5 flex justify-between gap-4 tabular-nums"
                      key={provider}
                    >
                      <span className="text-foreground/60">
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
      </section>

      {/* Providers serving this model */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-base font-semibold text-foreground">
            Providers serving this model
          </h2>
          <span className="text-xs text-foreground/60">
            Cheapest compatible verified offer wins · Automatic failover
          </span>
        </div>

        <div className="overflow-x-auto rounded-lg border border-foreground/10">
          <table className="w-full border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-foreground/10 text-2xs font-semibold uppercase tracking-label text-foreground/60">
                <th className="px-4 py-3">Provider</th>
                <th className="px-4 py-3">Endpoint</th>
                <th className="px-4 py-3">List price</th>
                <th className="px-4 py-3">Effective</th>
                <th className="px-4 py-3">Routing</th>
              </tr>
            </thead>
            <tbody>
              {providerRows.map(
                ({ effectiveUsd, listUsd, offer, unitShort }) => {
                  const isSelected = selectedRow?.offer.id === offer.id;
                  return (
                    <tr
                      className={`border-b border-foreground/10 last:border-b-0 ${
                        isSelected ? 'bg-foreground/5' : ''
                      }`}
                      key={offer.id}
                    >
                      <td className="px-4 py-3 font-medium text-foreground">
                        <Button
                          onClick={() => setSelectedProviderId(offer.id)}
                          size={ButtonSize.SM}
                          type="button"
                          variant={
                            isSelected
                              ? ButtonVariant.SECONDARY
                              : ButtonVariant.GHOST
                          }
                        >
                          {providerLabel(offer.provider)}
                        </Button>
                      </td>
                      <td className="px-4 py-3 font-mono text-xs text-foreground/70">
                        {offer.endpoint}
                      </td>
                      <td className="px-4 py-3 tabular-nums text-foreground/80">
                        {listUsd !== null
                          ? `${formatUsd(listUsd)}/${unitShort}`
                          : '-'}
                      </td>
                      <td className="px-4 py-3 tabular-nums text-foreground">
                        {effectiveUsd !== null
                          ? `${formatUsd(effectiveUsd)}/${unitShort}`
                          : '-'}
                        {offer.isPromotionActive && offer.promoDiscountPct ? (
                          <Badge className="ml-2" variant="secondary">
                            -{Math.round(offer.promoDiscountPct)}% promo
                          </Badge>
                        ) : null}
                      </td>
                      <td className="px-4 py-3">
                        {offer.isActive ? (
                          <Badge
                            variant={offer.isCheapest ? 'default' : 'secondary'}
                          >
                            {offer.isCheapest
                              ? 'Active · Cheapest'
                              : 'Fallback'}
                          </Badge>
                        ) : (
                          <Badge variant="outline">Inactive</Badge>
                        )}
                      </td>
                    </tr>
                  );
                },
              )}
            </tbody>
          </table>
        </div>

        {selectedRow ? (
          <ProviderInspectorCard
            offer={selectedRow.offer}
            unitShort={selectedRow.unitShort}
          />
        ) : null}
      </section>

      {/* Price & Promotion Change Log */}
      {recentEvents.length > 0 ? (
        <section className="space-y-3">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="text-base font-semibold text-foreground">
              Detected price &amp; promotion history
            </h2>
            <span className="text-xs text-foreground/60">
              Recorded from scheduled provider contract syncs
            </span>
          </div>

          <div className="overflow-x-auto rounded-lg border border-foreground/10">
            <table className="w-full border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-foreground/10 text-2xs font-semibold uppercase tracking-label text-foreground/60">
                  <th className="px-4 py-3">Date</th>
                  <th className="px-4 py-3">Provider</th>
                  <th className="px-4 py-3">Event</th>
                  <th className="px-4 py-3">Observed range</th>
                  <th className="px-4 py-3">Status</th>
                </tr>
              </thead>
              <tbody>
                {recentEvents.map((event) => {
                  const unitShort =
                    UNIT_SHORT[event.billingUnit ?? ''] ??
                    event.billingUnit ??
                    primaryUnitShort;
                  const rangeStr =
                    event.minUnitPriceUsd !== null &&
                    event.maxUnitPriceUsd !== null
                      ? Math.abs(
                          event.maxUnitPriceUsd - event.minUnitPriceUsd,
                        ) < 1e-6
                        ? `${formatUsd(event.minUnitPriceUsd)}/${unitShort}`
                        : `${formatUsd(event.minUnitPriceUsd)}–${formatUsd(event.maxUnitPriceUsd)}/${unitShort}`
                      : '-';
                  return (
                    <tr
                      className="border-b border-foreground/10 last:border-b-0"
                      key={event.id}
                    >
                      <td className="px-4 py-3 tabular-nums text-foreground/70">
                        {formatDateShort(event.observedAt)}
                      </td>
                      <td className="px-4 py-3 font-medium text-foreground">
                        {providerLabel(event.provider)}
                      </td>
                      <td className="px-4 py-3 text-foreground/80">
                        {event.eventType === 'PROMO_DETECTED'
                          ? `Promotion detected${event.promoDiscountPct ? ` (-${Math.round(event.promoDiscountPct)}%)` : ''}`
                          : event.eventType === 'PRICE_CHANGED'
                            ? 'Provider rate updated'
                            : event.eventType === 'SEEDED'
                              ? 'Added to Genfeed catalog'
                              : 'Contract & rate verified'}
                      </td>
                      <td className="px-4 py-3 tabular-nums text-foreground">
                        {rangeStr}
                      </td>
                      <td className="px-4 py-3">
                        <Badge
                          variant={event.isPromotion ? 'default' : 'secondary'}
                        >
                          {event.isPromotion ? 'Promo' : 'Verified'}
                        </Badge>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}
    </div>
  );
}

function ProviderInspectorCard({
  offer,
  unitShort,
}: {
  offer: PublicModelProviderOffer;
  unitShort: string;
}) {
  return (
    <div className="grid gap-4 rounded-lg border border-foreground/10 bg-foreground/5 p-4 sm:grid-cols-3">
      <div>
        <div className="text-2xs font-medium uppercase tracking-label text-foreground/60">
          Selected provider
        </div>
        <div className="mt-1 text-sm font-medium text-foreground">
          {providerLabel(offer.provider)}
        </div>
        <div className="mt-0.5 font-mono text-xs text-foreground/60">
          {offer.endpoint}
        </div>
      </div>

      <div>
        <div className="text-2xs font-medium uppercase tracking-label text-foreground/60">
          Verified tiers
        </div>
        <div className="mt-1 text-xs text-foreground/80">
          {offer.rates.length > 0
            ? offer.rates
                .slice(0, 4)
                .map(
                  (rate) =>
                    `${variantLabel(rate.when)}: ${formatUsd(rate.unitPriceUsd)}/${unitShort}`,
                )
                .join(' · ')
            : '-'}
        </div>
      </div>

      <div>
        <div className="text-2xs font-medium uppercase tracking-label text-foreground/60">
          Verification &amp; source
        </div>
        <div className="mt-1 text-xs text-foreground/80">
          {offer.verifiedAt
            ? `Verified ${formatDateShort(offer.verifiedAt)}`
            : '-'}
          {offer.sourceUrl ? (
            <>
              {' · '}
              <a
                className="underline underline-offset-4 hover:text-foreground"
                href={offer.sourceUrl}
                rel="noreferrer"
                target="_blank"
              >
                Provider page
              </a>
            </>
          ) : null}
        </div>
      </div>
    </div>
  );
}
