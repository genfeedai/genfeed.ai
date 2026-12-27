'use client';

import { useAnalyticsContext } from '@contexts/analytics/analytics-context';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import type { FilterMenuProps } from '@genfeedai/props/ui/forms/filter-menu.props';
import { getDateRangeWithDefaults } from '@helpers/utils/date-range.util';
import { useAuthedQuery } from '@hooks/auth/use-authed-query/use-authed-query';
import { useCollectionScope } from '@hooks/navigation/use-collection-scope/use-collection-scope';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import { AnalyticsService } from '@services/analytics/analytics.service';
import { accountFilterOption } from '@ui/display/connected-account/account-filter-option';
import FilterMenu from '@ui/navigation/filter-menu/FilterMenu';
import { InlineMessage } from '@ui/primitives/inline-message';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { toAccountConnection } from '@/features/analytics/accounts/account-analytics-connection';
import { buildAnalyticsPerformanceQuery } from '@/features/analytics/reporting-selection';

/** The same URL-backed selection feeds totals, charts and destination rankings. */
export default function AnalyticsReportingFilters({
  facets,
  onClear,
}: Partial<Pick<FilterMenuProps, 'facets' | 'onClear'>> = {}) {
  const translate = useTranslations('pages.analytics.reporting');
  const accountsT = useTranslations('pages.analytics.accounts');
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
    queryFn: async (service, signal) => {
      const scope = {
        organizationId,
        brandId,
        startDate,
        endDate,
        limit: 100,
        status: 'all',
      };
      const first = await service.getAccountAnalytics({ ...scope, page: 1 });
      const rows = [...first.accounts];
      for (let page = 2; page <= first.totalPages; page++) {
        signal?.throwIfAborted();
        const next = await service.getAccountAnalytics({ ...scope, page });
        rows.push(...next.accounts);
      }
      return { ...first, accounts: rows };
    },
  });
  const selectionQuery = buildAnalyticsPerformanceQuery({
    startDate,
    endDate,
    platform: filters.platform,
    credentialId: filters.credentialId,
  });
  const identities =
    accounts.data?.accounts.map((account) => account.identity) ?? [];
  const selectedAccount = identities.find(
    (account) => account.credentialId === filters.credentialId,
  );
  return (
    <div
      role="group"
      aria-label={translate('filters')}
      className="flex flex-wrap items-center gap-3"
    >
      <FilterMenu
        isAttached={Boolean(facets)}
        onClear={() => {
          onClear?.();
          setFilter('platform', undefined);
          setFilter('credentialId', undefined);
        }}
        facets={[
          ...(facets ?? []),
          {
            key: 'platform',
            label: translate('network'),
            selection: 'single',
            defaultValue: 'all',
            value: filters.platform ?? 'all',
            onChange: (value) => {
              setFilter('platform', value === 'all' ? undefined : value);
              if (
                value !== 'all' &&
                filters.credentialId &&
                selectedAccount?.platform !== value
              ) {
                setFilter('credentialId', undefined);
              }
            },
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
              ...(filters.platform ? [filters.platform] : []),
              ...identities.map((account) => account.platform),
            ]
              .filter((value, index, values) => values.indexOf(value) === index)
              .map((value) => ({
                value,
                label: value === 'all' ? translate('allNetworks') : value,
              })),
          },
          {
            key: 'credentialId',
            searchPlaceholder: accountsT('searchAccounts'),
            label: translate('account'),
            selection: 'single',
            defaultValue: 'all',
            value: filters.credentialId ?? 'all',
            onChange: (value) => {
              setFilter('credentialId', value === 'all' ? undefined : value);
              const account = identities.find(
                (identity) => identity.credentialId === value,
              );
              if (
                account &&
                filters.platform &&
                account.platform !== filters.platform
              ) {
                setFilter('platform', account.platform);
              }
            },
            options: [
              { value: 'all', label: translate('allAccounts') },
              ...identities.map((account) =>
                accountFilterOption(
                  {
                    ...toAccountConnection(account),
                    name: account.label || account.externalName,
                  },
                  account.credentialId,
                ),
              ),
              ...(filters.credentialId && !selectedAccount
                ? [
                    {
                      value: filters.credentialId,
                      label: translate('accountUnavailable'),
                    },
                  ]
                : []),
            ],
          },
        ]}
      />
      <p className="sr-only" aria-live="polite">
        {translate('scope', {
          startDate,
          endDate,
          network: filters.platform ?? translate('allNetworks'),
          account: filters.credentialId
            ? selectedAccount?.label ||
              selectedAccount?.externalHandle ||
              selectedAccount?.externalName ||
              selectedAccount?.platform ||
              translate('accountUnavailable')
            : translate('allAccounts'),
        })}
      </p>
      {selectedAccount ? (
        <Link
          className="text-sm underline"
          href={href(
            `${APP_ROUTES.ANALYTICS.ACCOUNTS}/${encodeURIComponent(selectedAccount.credentialId)}?${selectionQuery}`,
          )}
        >
          {translate('accountDetail')}
        </Link>
      ) : null}
      {accounts.isError ? (
        <InlineMessage size="xs" tone="muted">
          {translate('accountChoicesError')}
        </InlineMessage>
      ) : null}
    </div>
  );
}
