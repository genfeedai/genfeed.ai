'use client';

import ModelPricingDetails from '@app/(protected)/admin/automation/models/model-pricing-details';
import { ButtonVariant } from '@genfeedai/contracts';
import { APP_ROUTES, modelSlugFromKey } from '@genfeedai/contracts/constants';
import type {
  AdminModelDetail,
  ModelPriceObservationPoint,
  UpdateModelProviderRouting,
} from '@genfeedai/contracts/interfaces';
import { useRouteParams } from '@genfeedai/hooks/navigation/use-route-params';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import type { TableAction, TableColumn } from '@props/ui/display/table.props';
import { AdminModelDetailService } from '@services/admin/model-detail.service';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Card from '@ui/card/Card';
import Table from '@ui/display/table/Table';
import { Alert, AlertActions, AlertDescription } from '@ui/primitives/alert';
import { Badge } from '@ui/primitives/badge';
import { Button } from '@ui/primitives/button';
import { Form } from '@ui/primitives/form';
import { InlineMessage } from '@ui/primitives/inline-message';
import { Input } from '@ui/primitives/input';
import { Label } from '@ui/primitives/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@ui/primitives/select';
import { MetaLine } from '@ui/typography/meta-line';
import { Power, PowerOff, ToggleLeft, ToggleRight } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type {
  AdminModelOffer,
  AdminModelPricingRow,
  AdminModelProviderUsage,
} from '@/features/admin/props/model-detail.props';

const usd = (value: number) =>
  new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    maximumFractionDigits: 10,
  }).format(value);

export default function ModelDetailContent() {
  const t = useTranslations('pages.adminModelDetail');
  const params = useRouteParams<{ modelId: string }>();
  const [days, setDays] = useState(30);
  const [candidate, setCandidate] = useState('');
  const [modelDraft, setModelDraft] = useState<Pick<
    AdminModelDetail,
    'id' | 'label' | 'description'
  > | null>(null);
  const queryClient = useQueryClient();
  const getService = useAuthedService((token: string) =>
    AdminModelDetailService.getInstance(token),
  );
  const modelId = params.modelId ?? '';
  const key = ['admin-model-detail', modelId, days];
  const {
    data: model,
    isPending,
    isError,
    refetch,
  } = useQuery({
    queryKey: key,
    queryFn: async ({ signal }) =>
      (await getService()).detail(modelId, days, signal),
    enabled: modelId.length > 0,
    retry: false,
  });
  const update = useMutation({
    mutationFn: async (patch: UpdateModelProviderRouting) =>
      (await getService()).update(modelId, patch),
    onSuccess: () =>
      queryClient.invalidateQueries({
        queryKey: ['admin-model-detail', modelId],
      }),
  });
  const providerUpdate = useMutation({
    mutationFn: async (input: { provider: string; isActive: boolean }) =>
      (await getService()).setProviderActive(input.provider, input.isActive),
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: ['admin-model-detail'] }),
  });
  const daily = useMemo(() => {
    const points = new Map<
      string,
      { date: string; generations: number; vendorCostUsd: number }
    >();
    for (let index = days - 1; index >= 0; index--) {
      const date = new Date(Date.now() - index * 86400000)
        .toISOString()
        .slice(0, 10);
      points.set(date, { date, generations: 0, vendorCostUsd: 0 });
    }
    for (const point of model?.usage ?? []) {
      const current = points.get(point.date);
      if (current) {
        current.generations += point.generations;
        current.vendorCostUsd += point.vendorCostUsd;
      }
    }
    return [...points.values()];
  }, [model, days]);
  const providers = useMemo(() => {
    const points = new Map<string, AdminModelProviderUsage>();
    for (const point of model?.usage ?? []) {
      const current = points.get(point.provider) ?? {
        provider: point.provider,
        generations: 0,
        vendorCostUsd: 0,
      };
      current.generations += point.generations;
      current.vendorCostUsd += point.vendorCostUsd;
      points.set(point.provider, current);
    }
    return [...points.values()];
  }, [model]);
  const busy = update.isPending || providerUpdate.isPending;
  if (isPending)
    return (
      <InlineMessage className="p-6" tone="muted">
        {t('loading')}
      </InlineMessage>
    );
  if (isError || !model)
    return (
      <div className="p-6">
        <Alert variant="destructive">
          <AlertDescription>{t('loadError')}</AlertDescription>
          <AlertActions>
            <Button
              variant={ButtonVariant.SECONDARY}
              onClick={() => void refetch()}
            >
              {t('retry')}
            </Button>
          </AlertActions>
        </Alert>
      </div>
    );
  const draft = modelDraft?.id === model.id ? modelDraft : model;
  const offerColumns: TableColumn<AdminModelOffer>[] = [
    {
      className: 'font-medium',
      header: t('provider'),
      key: 'provider',
      render: (offer) => (
        <>
          {offer.provider}
          {offer.executionModelId !== model.id && (
            <Link
              className="block text-xs text-muted-foreground underline"
              href={`${APP_ROUTES.ADMIN.AUTOMATION.MODELS}/${encodeURIComponent(offer.executionModelId)}`}
            >
              {t('registrationSettings')}
            </Link>
          )}
        </>
      ),
    },
    {
      header: t('endpoint'),
      key: 'endpoint',
      render: (offer) => <code className="text-xs">{offer.endpoint}</code>,
    },
    {
      header: t('pricing'),
      key: 'hasReviewedPricing',
      render: (offer) => (
        <Badge variant={offer.hasReviewedPricing ? 'secondary' : 'warning'}>
          {offer.hasReviewedPricing ? t('reviewed') : t('unpriced')}
        </Badge>
      ),
    },
    {
      header: t('offer'),
      key: 'isActive',
      render: (offer) => (
        <Badge variant={offer.isActive ? 'secondary' : 'outline'}>
          {offer.isActive ? t('active') : t('inactive')}
        </Badge>
      ),
    },
    {
      header: t('providerAvailability'),
      key: 'isProviderActive',
      render: (offer) => (
        <Badge variant={offer.isProviderActive ? 'secondary' : 'outline'}>
          {offer.isProviderActive ? t('active') : t('inactive')}
        </Badge>
      ),
    },
  ];
  const offerActions: TableAction<AdminModelOffer>[] = [
    {
      icon: (offer) => (offer.isActive ? <ToggleRight /> : <ToggleLeft />),
      isDisabled: () => busy,
      onClick: (offer) =>
        update.mutate({
          executionModelId: offer.executionModelId,
          isActive: !offer.isActive,
        }),
      tooltip: (offer) =>
        offer.isActive ? t('disableOffer') : t('enableOffer'),
    },
    {
      icon: (offer) => (offer.isProviderActive ? <PowerOff /> : <Power />),
      isDisabled: () => busy,
      onClick: (offer) =>
        providerUpdate.mutate({
          provider: offer.provider,
          isActive: !offer.isProviderActive,
        }),
      tooltip: (offer) =>
        offer.isProviderActive
          ? t('disableProviderGlobally')
          : t('enableProviderGlobally'),
    },
  ];
  const pricingRows: AdminModelPricingRow[] =
    model.offers.flatMap<AdminModelPricingRow>((offer) =>
      offer.rates.length
        ? offer.rates.map((rate) => ({
            key: `${offer.id}-${rate.component}-${rate.unit}-${JSON.stringify(rate.when)}`,
            offer,
            rate,
          }))
        : [{ key: offer.id, offer, rate: null }],
    );
  const pricingColumns: TableColumn<AdminModelPricingRow>[] = [
    {
      header: t('provider'),
      key: 'provider',
      render: ({ offer }) => offer.provider,
    },
    {
      header: t('variant'),
      key: 'variant',
      render: ({ rate }) => {
        if (!rate) {
          return t('priceUnavailable');
        }
        const settings = Object.entries(rate.when).map(
          ([name, value]) => `${name}: ${value}`,
        );
        return (
          <MetaLine
            isInline
            items={settings.length ? settings : [t('allSupportedSettings')]}
          />
        );
      },
    },
    {
      header: t('component'),
      key: 'component',
      render: ({ rate }) => rate?.component,
    },
    {
      header: t('providerPricePerUnit'),
      key: 'providerPrice',
      render: ({ rate }) =>
        rate ? (
          <MetaLine
            isInline
            items={[
              t(rate.isPerOutput ? 'unitPricePerOutput' : 'unitPrice', {
                price: usd(rate.unitPriceUsd),
                unit: rate.unit,
              }),
              rate.includedUnits
                ? t('includes', { count: rate.includedUnits })
                : null,
              rate.minimumUnits
                ? t('minimum', { count: rate.minimumUnits })
                : null,
              rate.roundUnitsTo
                ? t('roundsTo', { count: rate.roundUnitsTo })
                : null,
            ]}
          />
        ) : null,
    },
    {
      header: t('withMargin'),
      key: 'withMargin',
      render: ({ rate }) =>
        rate
          ? t('unitPrice', {
              price: usd(rate.unitPriceUsd * model.marginMultiplier),
              unit: rate.unit,
            })
          : null,
    },
    {
      header: t('verified'),
      key: 'verified',
      render: ({ offer, rate }) =>
        rate ? (offer.verifiedAt?.slice(0, 10) ?? t('unverified')) : null,
    },
    {
      header: t('source'),
      key: 'source',
      render: ({ offer, rate }) =>
        rate && offer.sourceUrl ? (
          <a
            href={offer.sourceUrl}
            rel="noreferrer"
            target="_blank"
            className="underline"
          >
            {t('providerPricingLink')}
          </a>
        ) : null,
    },
  ];
  const usageColumns: TableColumn<AdminModelProviderUsage>[] = [
    { header: t('provider'), key: 'provider' },
    {
      header: t('recordedGenerations'),
      key: 'generations',
      render: (provider) => provider.generations.toLocaleString('en-US'),
    },
    {
      header: t('vendorCost'),
      key: 'vendorCostUsd',
      render: (provider) => usd(provider.vendorCostUsd),
    },
  ];
  const priceHistoryRows = [...(model.priceHistory ?? [])].sort(
    (left, right) => Date.parse(right.observedAt) - Date.parse(left.observedAt),
  );
  const priceHistoryColumns: TableColumn<ModelPriceObservationPoint>[] = [
    {
      header: t('priceHistoryDate'),
      key: 'observedAt',
      render: (row) => row.observedAt.slice(0, 10),
    },
    {
      header: t('provider'),
      key: 'provider',
      render: (row) => row.provider,
    },
    {
      header: t('priceHistoryEvent'),
      key: 'eventType',
      render: (row) =>
        row.isPromotion && row.promoDiscountPct
          ? `${row.eventType} (-${Math.round(row.promoDiscountPct)}%)`
          : row.eventType,
    },
    {
      header: t('priceHistoryRange'),
      key: 'minUnitPriceUsd',
      render: (row) => {
        if (row.minUnitPriceUsd === null) return '-';
        const unit = row.billingUnit ?? 'unit';
        if (
          row.maxUnitPriceUsd !== null &&
          Math.abs(row.maxUnitPriceUsd - row.minUnitPriceUsd) > 1e-6
        ) {
          return `${usd(row.minUnitPriceUsd)} – ${usd(row.maxUnitPriceUsd)} / ${unit}`;
        }
        return `${usd(row.minUnitPriceUsd)} / ${unit}`;
      },
    },
    {
      header: t('priceHistoryStatus'),
      key: 'isPromotion',
      render: (row) => (
        <Badge variant={row.isPromotion ? 'default' : 'secondary'}>
          {row.isPromotion ? t('priceHistoryPromo') : t('priceHistoryVerified')}
        </Badge>
      ),
    },
  ];
  return (
    <main className="mx-auto w-full max-w-7xl space-y-8 p-6">
      <header className="space-y-3">
        <Link
          className="text-sm text-muted-foreground hover:text-foreground"
          href={APP_ROUTES.ADMIN.AUTOMATION.MODELS}
        >
          {t('backToModels')}
        </Link>
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-semibold">{model.label}</h1>
            <MetaLine as="p" size="sm" items={[model.key, model.category]} />
          </div>
          <div className="flex items-center gap-3">
            <a
              className="text-sm text-muted-foreground underline underline-offset-4 hover:text-foreground"
              href={`https://genfeed.ai/models/${modelSlugFromKey(model.key)}`}
              rel="noreferrer"
              target="_blank"
            >
              {t('viewPublicPage')}
            </a>
            <Badge>{model.isActive ? t('active') : t('inactive')}</Badge>
          </div>
        </div>
      </header>
      <section className="space-y-4" aria-labelledby="model-settings">
        <h2 id="model-settings" className="text-lg font-semibold">
          {t('modelSettings')}
        </h2>
        <Form
          spacing="default"
          key={model.id}
          onSubmit={(event) => {
            event.preventDefault();
            update.mutate({
              label: draft.label,
              description: draft.description ?? '',
            });
          }}
        >
          <div className="grid gap-4 md:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="model-label">{t('modelName')}</Label>
              <Input
                id="model-label"
                name="label"
                value={draft.label}
                onChange={(event) =>
                  setModelDraft({
                    id: model.id,
                    label: event.target.value,
                    description: draft.description,
                  })
                }
                required
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="model-description">{t('description')}</Label>
              <Input
                id="model-description"
                name="description"
                value={draft.description ?? ''}
                onChange={(event) =>
                  setModelDraft({
                    id: model.id,
                    label: draft.label,
                    description: event.target.value,
                  })
                }
              />
            </div>
          </div>
          <div className="flex gap-3">
            <Button type="submit" disabled={busy}>
              {t('saveModel')}
            </Button>
            <Button
              type="button"
              variant={ButtonVariant.SECONDARY}
              disabled={busy}
              onClick={() => update.mutate({ isModelActive: !model.isActive })}
            >
              {model.isActive ? t('deactivateModel') : t('activateModel')}
            </Button>
          </div>
        </Form>
      </section>
      {(update.isError || providerUpdate.isError) && (
        <Alert variant="destructive">
          <AlertDescription>{t('saveError')}</AlertDescription>
        </Alert>
      )}
      <section className="space-y-4" aria-labelledby="model-routing">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 id="model-routing" className="text-lg font-semibold">
              {t('providerConnections')}
            </h2>
            <p className="text-sm text-muted-foreground">{t('routingHint')}</p>
          </div>
          <Select
            value={model.pinnedProvider ?? 'automatic'}
            onValueChange={(value) =>
              update.mutate({
                pinnedProvider: value === 'automatic' ? null : value,
              })
            }
            disabled={busy}
          >
            <SelectTrigger className="w-64" aria-label={t('routingProvider')}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="automatic">{t('automaticRouting')}</SelectItem>
              {[...new Set(model.offers.map((offer) => offer.provider))].map(
                (provider) => (
                  <SelectItem key={provider} value={provider}>
                    {t('pinProvider', { provider })}
                  </SelectItem>
                ),
              )}
            </SelectContent>
          </Select>
        </div>
        <Table<AdminModelOffer>
          actions={offerActions}
          ariaLabel={t('routingProvider')}
          columns={offerColumns}
          getRowKey={(offer) => offer.id}
          items={model.offers}
        />
        <div className="flex flex-wrap gap-3">
          <Select value={candidate} onValueChange={setCandidate}>
            <SelectTrigger className="w-96" aria-label={t('connectAria')}>
              <SelectValue placeholder={t('connectPlaceholder')} />
            </SelectTrigger>
            <SelectContent>
              {model.candidates
                .filter(
                  (item) =>
                    !model.offers.some(
                      (offer) => offer.executionModelId === item.id,
                    ),
                )
                .map((item) => (
                  <SelectItem key={item.id} value={item.id}>
                    <MetaLine
                      isInline
                      items={[item.provider, item.label, item.key]}
                    />
                  </SelectItem>
                ))}
            </SelectContent>
          </Select>
          <Button
            disabled={!candidate || busy}
            onClick={() => {
              update.mutate({ executionModelId: candidate, isActive: true });
              setCandidate('');
            }}
          >
            {t('connectProvider')}
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">{t('connectHint')}</p>
      </section>
      <section className="space-y-4" aria-labelledby="model-prices">
        <h2 id="model-prices" className="text-lg font-semibold">
          {t('pricingTable')}
        </h2>
        <p className="text-sm text-muted-foreground">{t('pricingTableHint')}</p>
        <Table<AdminModelPricingRow>
          ariaLabel={t('pricingTable')}
          columns={pricingColumns}
          getRowKey={(row) => row.key}
          items={pricingRows}
        />
      </section>
      <section className="space-y-4" aria-labelledby="model-price-history">
        <h2 id="model-price-history" className="text-lg font-semibold">
          {t('priceHistoryTitle')}
        </h2>
        <p className="text-sm text-muted-foreground">{t('priceHistoryHint')}</p>
        {priceHistoryRows.length > 0 ? (
          <Table<ModelPriceObservationPoint>
            ariaLabel={t('priceHistoryTitle')}
            columns={priceHistoryColumns}
            getRowKey={(row) => row.id}
            items={priceHistoryRows}
          />
        ) : (
          <p className="text-sm text-muted-foreground">
            {t('priceHistoryEmpty')}
          </p>
        )}
      </section>
      <section className="space-y-4" aria-labelledby="model-usage">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 id="model-usage" className="text-lg font-semibold">
              {t('usageTitle')}
            </h2>
            <p className="text-sm text-muted-foreground">{t('usageHint')}</p>
          </div>
          <Select
            value={String(days)}
            onValueChange={(value) => setDays(Number(value))}
          >
            <SelectTrigger
              className="w-36 shrink-0"
              aria-label={t('usagePeriod')}
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {[7, 30, 90].map((value) => (
                <SelectItem key={value} value={String(value)}>
                  {t('days', { count: value })}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="grid gap-6 md:grid-cols-2">
          <Card isHeaderInside label={t('generationsOverTime')}>
            <div
              className="h-64"
              role="img"
              aria-label={t('dailyGenerationsAria')}
            >
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={daily}>
                  <CartesianGrid stroke="hsl(var(--border))" vertical={false} />
                  <XAxis
                    dataKey="date"
                    tickFormatter={(date: string) => date.slice(5)}
                  />
                  <YAxis allowDecimals={false} />
                  <Tooltip />
                  <Area
                    dataKey="generations"
                    stroke="hsl(var(--foreground))"
                    fill="hsl(var(--muted))"
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </Card>
          <Card isHeaderInside label={t('usageByProvider')}>
            <div
              className="h-64"
              role="img"
              aria-label={t('providerGenerationsAria')}
            >
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={providers}>
                  <XAxis dataKey="provider" />
                  <YAxis allowDecimals={false} />
                  <Tooltip />
                  <Bar dataKey="generations" fill="hsl(var(--foreground))" />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </Card>
        </div>
        {!model.usage.length && (
          <p className="text-sm text-muted-foreground">{t('noUsage')}</p>
        )}
        <Table<AdminModelProviderUsage>
          ariaLabel={t('usageTitle')}
          columns={usageColumns}
          getRowKey={(provider) => provider.provider}
          items={providers}
        />
      </section>
      <section className="space-y-4">
        <h2 className="text-lg font-semibold">{t('pricingReview')}</h2>
        <ModelPricingDetails modelId={model.id} />
      </section>
    </main>
  );
}
