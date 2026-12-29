'use client';
import { ButtonVariant } from '@genfeedai/contracts';
import type {
  GoogleSearchConsoleSearchAnalyticsRow,
  OrganicSearchReport,
  SearchMetrics,
} from '@genfeedai/contracts/interfaces';
import { useSettingsModalHref } from '@genfeedai/hooks/navigation/use-settings-href';
import { useAuthedQuery } from '@hooks/auth/use-authed-query/use-authed-query';
import { useCollectionScope } from '@hooks/navigation/use-collection-scope/use-collection-scope';
import { ServicesService } from '@services/external/services.service';
import AppTable from '@ui/display/table/Table';
import ViewMenu from '@ui/navigation/view-menu/ViewMenu';
import { Button } from '@ui/primitives/button';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@ui/primitives/collapsible';
import { EmptyState } from '@ui/primitives/empty-state';
import { InlineMessage } from '@ui/primitives/inline-message';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@ui/primitives/select';
import { MetaLine } from '@ui/typography/meta-line';
import Link from 'next/link';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';

import { CitationReport, SearchArchive } from './SearchFiles';

type PanelProps = { onBrief?: (brief: string) => void };
const metrics = ['clicks', 'impressions', 'ctr', 'position'] as const;
const dimensions = [
  'queries',
  'pages',
  'countries',
  'devices',
  'daily',
] as const;
const service = (token: string) =>
  new ServicesService('google-search-console', token);

export default function OrganicSearchPanel({ onBrief }: PanelProps) {
  const t = useTranslations('common.organicSearch');
  return (
    <Collapsible className="mb-4 border-b border-border">
      <CollapsibleTrigger>
        {onBrief ? t('briefs') : t('title')}
      </CollapsibleTrigger>
      <CollapsibleContent className="grid-cols-1">
        <ScopedReport onBrief={onBrief} />
      </CollapsibleContent>
    </Collapsible>
  );
}

function ScopedReport({ onBrief }: PanelProps) {
  const { brandId, organizationId } = useCollectionScope();
  if (!brandId || !organizationId) return null;
  return (
    <Report
      key={brandId}
      brandId={brandId}
      organizationId={organizationId}
      onBrief={onBrief}
    />
  );
}
function Report({
  brandId,
  organizationId,
  onBrief,
}: PanelProps & { brandId: string; organizationId: string }) {
  const t = useTranslations('common.organicSearch');
  const connectors = useSettingsModalHref();
  const [siteUrl, setSite] = useState<string>();
  const [days, setDays] = useState(28);
  const query = useAuthedQuery({
    queryKey: [
      'organic-search',
      organizationId,
      brandId,
      siteUrl ?? null,
      days,
    ],
    service,
    queryFn: (client, signal) =>
      client.searchReport({ brandId, siteUrl, days }, signal),
  });
  // The initial live request can fail before the property picker has any data.
  const fallback = useAuthedQuery({
    queryKey: ['organic-search-properties', organizationId, brandId],
    service,
    enabled: !onBrief && query.isError && !query.data,
    queryFn: (client, signal) =>
      client.searchReport({ brandId, days: 28, propertiesOnly: true }, signal),
  });
  const { report, weeklyReview } = query.data ?? {};
  const properties = query.data?.properties ?? fallback.data?.properties ?? [];
  const archiveSite =
    properties.length === 1
      ? properties[0]
      : siteUrl && properties.includes(siteUrl)
        ? siteUrl
        : undefined;
  const [weekly, setWeekly] = useState(false);
  const items =
    weekly && weeklyReview
      ? weeklyReview.opportunities
      : (report?.opportunities ?? []);
  return (
    <div className="mt-4 space-y-4 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        {properties.length > 1 ? (
          <Select
            value={siteUrl ?? ''}
            onValueChange={(value) => {
              setSite(value);
              setWeekly(false);
            }}
          >
            <SelectTrigger
              aria-label={t('property')}
              className="w-auto max-w-full"
            >
              <SelectValue placeholder={t('property')} />
            </SelectTrigger>
            <SelectContent>
              {properties.map((property) => (
                <SelectItem key={property} value={property}>
                  {property}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        ) : (
          <strong>{properties[0]}</strong>
        )}
        <div
          className="flex items-center gap-1"
          role="group"
          aria-label={t('period')}
        >
          <span className="text-xs text-muted-foreground">{t('period')}</span>
          <ViewMenu
            trigger="label"
            activeView={String(days)}
            options={[7, 28, 90].map((period) => ({
              type: String(period),
              label: t('days', { days: period }),
              icon: null,
            }))}
            onChange={(value) => {
              setDays(Number(value));
              setWeekly(false);
            }}
          />
        </div>
        <Link className="underline" href={connectors('brand/accounts')}>
          {t('connect')}
        </Link>
      </div>
      {!onBrief ? <CitationReport key={siteUrl ?? brandId} /> : null}
      {query.isPending ? (
        <InlineMessage tone="muted">{t('loading')}</InlineMessage>
      ) : null}
      {query.isError ? (
        <div role="alert">
          <EmptyState
            surface="card"
            title={t('failed')}
            action={{
              label: t('retry'),
              onClick: () => void query.refetch(),
            }}
          />
        </div>
      ) : null}
      {!onBrief && archiveSite ? (
        <SearchArchive
          key={`archive-${archiveSite}`}
          brandId={brandId}
          siteUrl={archiveSite}
        />
      ) : null}
      {report ? (
        <>
          <MetaLine
            as="p"
            isInline
            color="muted"
            items={[
              <>
                {report.startDate}
                {' – '}
                {report.endDate}
              </>,
              <>
                {t('prior')} {report.previousStartDate}
                {' – '}
                {report.previousEndDate}
              </>,
            ]}
          />
          {!onBrief ? <SearchMetricsTable report={report} /> : null}
          <h3 className="font-semibold">{t('briefs')}</h3>
          {weeklyReview ? (
            <Button
              variant={ButtonVariant.SECONDARY}
              label={
                weekly
                  ? t('current')
                  : t('weekly', { date: weeklyReview.endDate })
              }
              onClick={() => setWeekly(!weekly)}
            />
          ) : null}
          {!items.length ? <p>{t('empty')}</p> : null}
          {items.map((item) => (
            <div
              key={item.query + item.page}
              className="flex flex-wrap items-center justify-between gap-3 border-t border-border py-3"
            >
              <div className="min-w-0 flex-1 break-words">
                <MetaLine
                  isInline
                  items={[
                    <strong key="query">{item.query}</strong>,
                    t(item.reason === 'ctr' ? 'lowCtr' : item.reason),
                  ]}
                />
                <p className="text-xs text-muted-foreground">{item.page}</p>
                {item.competingPage ? (
                  <p className="text-xs text-muted-foreground">
                    {item.competingPage}
                  </p>
                ) : null}
                <MetaLine
                  as="p"
                  isInline
                  items={[
                    <>
                      {t('impressions')} {item.impressions}
                    </>,
                    <>
                      {t('clicks')}{' '}
                      {item.previousClicks !== undefined
                        ? `${item.previousClicks} → `
                        : ''}
                      {item.clicks}
                    </>,
                    <>
                      {t('position')} {item.position.toFixed(1)}
                    </>,
                  ]}
                />
              </div>
              {onBrief ? (
                <Button label={t('use')} onClick={() => onBrief(item.brief)} />
              ) : null}
            </div>
          ))}
          {!onBrief ? (
            <Collapsible>
              <CollapsibleTrigger>{t('audit')}</CollapsibleTrigger>
              <CollapsibleContent className="grid-cols-1">
                {report.sitemaps === null ? (
                  <p>{t('unavailable')}</p>
                ) : report.sitemaps.length === 0 ? (
                  <p>{t('noSitemap')}</p>
                ) : (
                  report.sitemaps.map((map) => (
                    <p className="break-all py-2" key={map.path}>
                      <MetaLine
                        isInline
                        items={[
                          map.path,
                          <>
                            {t('errors')} {map.errors}
                          </>,
                          <>
                            {t('warnings')} {map.warnings}
                          </>,
                        ]}
                      />
                    </p>
                  ))
                )}
                {report.audits.map((audit) => (
                  <div className="border-t border-border py-2" key={audit.page}>
                    <p className="break-all">{audit.page}</p>
                    <p>{audit.indexing ?? t('unavailable')}</p>
                    <p>
                      <MetaLine
                        isInline
                        items={
                          audit.issues.length ? audit.issues : [t('passed')]
                        }
                      />
                    </p>
                  </div>
                ))}
              </CollapsibleContent>
            </Collapsible>
          ) : null}
        </>
      ) : null}
    </div>
  );
}

function SearchMetricsTable({ report }: { report: OrganicSearchReport }) {
  const t = useTranslations('common.organicSearch');
  const locale = useLocale();
  const [group, setGroup] = useState<(typeof dimensions)[number]>('queries');
  function value<K extends keyof SearchMetrics>(
    row: Pick<SearchMetrics, K | 'impressions'>,
    key: K,
  ) {
    if (key === 'position' && !row.impressions) return '—';
    return row[key].toLocaleString(locale, {
      style: key === 'ctr' ? 'percent' : 'decimal',
      maximumFractionDigits: 1,
    });
  }
  return (
    <>
      <dl className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {metrics.map((metric) => (
          <div key={metric} className="border-l border-border pl-3">
            <dt>{t(metric)}</dt>
            <dd className="text-xl font-semibold tabular-nums">
              {value(report.current, metric)}
            </dd>
            <dd className="text-xs text-muted-foreground">
              {t('prior')} {value(report.previous, metric)}
            </dd>
          </div>
        ))}
      </dl>
      <h3 className="font-semibold">{t('aiSearch')}</h3>
      {report.generativeAi ? (
        report.generativeAi.current || report.generativeAi.previous ? (
          <dl className="grid grid-cols-2 gap-3 md:grid-cols-4">
            {(['clicks', 'impressions', 'ctr'] as const).map((metric) => (
              <div key={metric} className="border-l border-border pl-3">
                <dt>{t(metric)}</dt>
                <dd className="text-xl font-semibold tabular-nums">
                  {report.generativeAi?.current
                    ? value(report.generativeAi.current, metric)
                    : '—'}
                </dd>
                <dd className="text-xs text-muted-foreground">
                  {t('prior')}{' '}
                  {report.generativeAi?.previous
                    ? value(report.generativeAi.previous, metric)
                    : '—'}
                </dd>
              </div>
            ))}
          </dl>
        ) : (
          <p>{t('noData')}</p>
        )
      ) : (
        <p>{t('unavailable')}</p>
      )}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold">{t('title')}</h3>
        <ViewMenu
          trigger="label"
          activeView={group}
          options={dimensions.map((key) => ({
            label: t(key),
            type: key,
            icon: null,
          }))}
          onChange={setGroup}
        />
      </div>
      <AppTable<GoogleSearchConsoleSearchAnalyticsRow>
        ariaLabel={t(group)}
        columns={[
          {
            className: 'max-w-80 break-words',
            header: t(group),
            key: 'keys',
            render: (row) => row.keys[0],
            sortValue: (row) => row.keys[0],
          },
          ...metrics.map((metric) => ({
            className: 'text-right tabular-nums',
            header: t(metric),
            key: metric,
            render: (row: GoogleSearchConsoleSearchAnalyticsRow) =>
              value(row, metric),
          })),
        ]}
        density="compact"
        emptyLabel={t('noData')}
        getRowKey={(row) => row.keys[0]}
        items={report[group]}
      />
    </>
  );
}
