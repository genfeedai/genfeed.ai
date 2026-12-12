'use client';
import { ButtonVariant } from '@genfeedai/contracts';
import type {
  OrganicSearchReport,
  SearchMetrics,
} from '@genfeedai/contracts/interfaces';
import { useAuthedQuery } from '@hooks/auth/use-authed-query/use-authed-query';
import { useCollectionScope } from '@hooks/navigation/use-collection-scope/use-collection-scope';
import { ServicesService } from '@services/external/services.service';
import { Button } from '@ui/primitives/button';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@ui/primitives/collapsible';
import { SegmentedControl } from '@ui/primitives/segmented-control';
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
import { useConnectorsModalHref } from '@/features/connectors/modal/use-connectors-modal';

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
      <CollapsibleContent>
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
  const connectors = useConnectorsModalHref();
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
  const { properties = [], report, weeklyReview } = query.data ?? {};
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
        <SegmentedControl
          ariaLabel={t('days', { days })}
          options={[7, 28, 90].map((period) => ({
            value: String(period),
            label: t('days', { days: period }),
          }))}
          value={String(days)}
          onValueChange={(value) => {
            setDays(Number(value));
            setWeekly(false);
          }}
        />
        <Link className="underline" href={connectors('socials')}>
          {t('connect')}
        </Link>
      </div>
      {query.isPending ? <p role="status">{t('loading')}</p> : null}
      {query.isError ? (
        <div role="alert">
          {t('failed')}{' '}
          <Button label={t('retry')} onClick={() => void query.refetch()} />
        </div>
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
              <CollapsibleContent>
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
  function value(row: SearchMetrics, key: keyof SearchMetrics) {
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
      <div className="overflow-x-auto">
        <SegmentedControl
          ariaLabel={t('title')}
          value={group}
          options={dimensions.map((key) => ({ label: t(key), value: key }))}
          onValueChange={setGroup}
        />
      </div>
      <div className="max-h-80 overflow-auto">
        <table className="w-full text-right tabular-nums">
          <thead className="sticky top-0 bg-card">
            <tr>
              <th className="text-left">{t(group)}</th>
              {metrics.map((metric) => (
                <th className="px-2" key={metric}>
                  {t(metric)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {report[group].map((row) => (
              <tr key={row.keys[0]} className="border-t border-border">
                <td className="max-w-80 break-words py-2 text-left">
                  {row.keys[0]}
                </td>
                {metrics.map((metric) => (
                  <td className="px-2" key={metric}>
                    {value(row, metric)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
        {!report[group].length ? <p>{t('noData')}</p> : null}
      </div>
    </>
  );
}
