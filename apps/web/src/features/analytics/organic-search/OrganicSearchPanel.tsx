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
  const t = useTranslations('pages.analytics.search');
  const [open, setOpen] = useState(false);
  return (
    <details
      className="mb-4 rounded-xl border border-border bg-card p-4"
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary className="cursor-pointer text-sm font-medium">
        {onBrief ? t('briefs') : t('title')}
      </summary>
      {open ? <ScopedReport onBrief={onBrief} /> : null}
    </details>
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
  const t = useTranslations('pages.analytics.search');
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
          <select
            aria-label={t('property')}
            value={siteUrl ?? ''}
            onChange={(event) => setSite(event.target.value)}
            className="rounded-md border bg-background p-2"
          >
            <option disabled value="">
              {t('property')}
            </option>
            {properties.map((property) => (
              <option key={property} value={property}>
                {property}
              </option>
            ))}
          </select>
        ) : (
          <strong>{properties[0]}</strong>
        )}
        {[7, 28, 90].map((period) => (
          <Button
            key={period}
            label={t('days', { days: period })}
            variant={
              period === days ? ButtonVariant.DEFAULT : ButtonVariant.SECONDARY
            }
            onClick={() => {
              setDays(period);
              setWeekly(false);
            }}
          />
        ))}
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
          <p className="text-muted-foreground">
            {report.startDate} – {report.endDate} · {t('prior')}{' '}
            {report.previousStartDate} – {report.previousEndDate}
          </p>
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
              className="flex flex-wrap items-center justify-between gap-3 border-t py-3"
            >
              <div className="min-w-0 flex-1 break-words">
                <strong>{item.query}</strong> ·{' '}
                {t(item.reason === 'ctr' ? 'lowCtr' : item.reason)}
                <p className="text-xs text-muted-foreground">{item.page}</p>
                {item.competingPage ? (
                  <p className="text-xs text-muted-foreground">
                    {item.competingPage}
                  </p>
                ) : null}
                <p>
                  {t('impressions')} {item.impressions} · {t('clicks')}{' '}
                  {item.previousClicks !== undefined
                    ? `${item.previousClicks} → `
                    : ''}
                  {item.clicks} · {t('position')} {item.position.toFixed(1)}
                </p>
              </div>
              {onBrief ? (
                <Button label={t('use')} onClick={() => onBrief(item.brief)} />
              ) : null}
            </div>
          ))}
          {!onBrief ? (
            <details>
              <summary className="cursor-pointer">{t('audit')}</summary>
              {report.sitemaps === null ? (
                <p>{t('unavailable')}</p>
              ) : report.sitemaps.length === 0 ? (
                <p>{t('noSitemap')}</p>
              ) : (
                report.sitemaps.map((map) => (
                  <p className="break-all py-2" key={map.path}>
                    {map.path} · {t('errors')} {map.errors} · {t('warnings')}{' '}
                    {map.warnings}
                  </p>
                ))
              )}
              {report.audits.map((audit) => (
                <div className="border-t py-2" key={audit.page}>
                  <p className="break-all">{audit.page}</p>
                  <p>{audit.indexing ?? t('unavailable')}</p>
                  <p>{audit.issues.join(' · ') || t('passed')}</p>
                </div>
              ))}
            </details>
          ) : null}
        </>
      ) : null}
    </div>
  );
}

function SearchMetricsTable({ report }: { report: OrganicSearchReport }) {
  const t = useTranslations('pages.analytics.search');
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
          <div key={metric} className="rounded-lg bg-muted p-3">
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
      <div className="flex flex-wrap gap-1">
        {dimensions.map((key) => (
          <Button
            key={key}
            variant={
              group === key ? ButtonVariant.DEFAULT : ButtonVariant.SECONDARY
            }
            label={t(key)}
            onClick={() => setGroup(key)}
          />
        ))}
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
              <tr key={row.keys[0]} className="border-t">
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
