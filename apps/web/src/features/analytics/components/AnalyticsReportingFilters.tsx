'use client';

import { useAnalyticsContext } from '@contexts/analytics/analytics-context';
import { getDateRangeWithDefaults } from '@helpers/utils/date-range.util';
import { useAuthedQuery } from '@hooks/auth/use-authed-query/use-authed-query';
import { useCollectionScope } from '@hooks/navigation/use-collection-scope/use-collection-scope';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import { AnalyticsService } from '@services/analytics/analytics.service';
import FilterMenu from '@ui/navigation/filter-menu/FilterMenu';
import Link from 'next/link';

/** The same URL-backed selection feeds totals, charts and destination rankings. */
export default function AnalyticsReportingFilters() {
  const { dateRange, filters, setFilter } = useAnalyticsContext();
  const { organizationId, brandId } = useCollectionScope();
  const { href } = useOrgUrl();
  const { startDate, endDate } = getDateRangeWithDefaults(
    dateRange.startDate ?? undefined,
    dateRange.endDate ?? undefined,
  );
  const accounts = useAuthedQuery({
    isReady: Boolean(organizationId),
    queryKey: [
      'analytics',
      'reporting-accounts',
      organizationId,
      brandId,
      startDate,
      endDate,
    ],
    service: (token: string) => AnalyticsService.getInstance(token),
    queryFn: (service) =>
      service.getAccountAnalytics({
        organizationId,
        brandId,
        startDate,
        endDate,
        limit: 100,
      }),
  });
  const selectionQuery = new URLSearchParams({
    startDate,
    endDate,
    ...(filters.platform ? { platform: filters.platform } : {}),
    ...(filters.credentialId ? { credentialId: filters.credentialId } : {}),
  }).toString();
  const identities =
    accounts.data?.accounts.map((account) => account.identity) ?? [];
  const selectedAccount = identities.find(
    (account) => account.credentialId === filters.credentialId,
  );
  return (
    <div className="flex flex-wrap items-center gap-3">
      <Link
        className="text-sm underline"
        href={href(`/analytics/overview?${selectionQuery}`)}
      >
        Overview
      </Link>
      {brandId ? (
        <Link
          className="text-sm underline"
          href={href(`/analytics/posts?${selectionQuery}`)}
        >
          Posts
        </Link>
      ) : null}
      <FilterMenu
        onClear={() => {
          setFilter('platform', undefined);
          setFilter('credentialId', undefined);
        }}
        facets={[
          {
            key: 'platform',
            label: 'Network',
            selection: 'single',
            defaultValue: 'all',
            value: filters.platform ?? 'all',
            onChange: (value) =>
              setFilter('platform', value === 'all' ? undefined : value),
            options: [
              'all',
              'instagram',
              'tiktok',
              'youtube',
              'twitter',
              'facebook',
              'linkedin',
              'pinterest',
              'reddit',
              'medium',
              ...identities.map((account) => account.platform),
            ]
              .filter((value, index, values) => values.indexOf(value) === index)
              .map((value) => ({
                value,
                label: value === 'all' ? 'All networks' : value,
              })),
          },
          {
            key: 'credentialId',
            label: 'Account',
            selection: 'single',
            defaultValue: 'all',
            value: filters.credentialId ?? 'all',
            onChange: (value) =>
              setFilter('credentialId', value === 'all' ? undefined : value),
            options: [
              { value: 'all', label: 'All accounts' },
              ...identities.map((account) => ({
                value: account.credentialId,
                label: `${account.label || account.externalHandle || account.credentialId} · ${account.platform}`,
              })),
              ...(filters.credentialId && !selectedAccount
                ? [
                    {
                      value: filters.credentialId,
                      label: 'Selected account unavailable',
                    },
                  ]
                : []),
            ],
          },
        ]}
      />
      <p className="text-xs text-muted-foreground" aria-live="polite">
        {startDate} – {endDate} · UTC · {filters.platform ?? 'All networks'} ·{' '}
        {filters.credentialId
          ? selectedAccount?.label ||
            selectedAccount?.externalHandle ||
            'Selected account unavailable'
          : 'All accounts'}
      </p>
      {accounts.isError ? (
        <p role="status" className="text-xs text-muted-foreground">
          Couldn’t load account choices. Current filters still apply.
        </p>
      ) : null}
    </div>
  );
}
