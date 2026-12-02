'use client';

import { AnalyticsMetric, ButtonVariant } from '@genfeedai/contracts';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import type { IAccountAnalytics } from '@genfeedai/contracts/interfaces';
import { formatCompactNumberIntl } from '@helpers/formatting/format/format.helper';
import { getDateRangeWithDefaults } from '@helpers/utils/date-range.util';
import { useAuthedQuery } from '@hooks/auth/use-authed-query/use-authed-query';
import {
  isCollectionFetchReady,
  useCollectionScope,
} from '@hooks/navigation/use-collection-scope/use-collection-scope';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import { AnalyticsService } from '@services/analytics/analytics.service';
import { logger } from '@services/core/logger.service';
import ConnectedAccount from '@ui/display/connected-account/ConnectedAccount';
import { ListRow } from '@ui/lists/list-row/ListRow';
import { Button } from '@ui/primitives/button';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { WorkspaceSurface } from '@/components/overview/WorkspaceSurface';
import type { AnalyticsTopAccountsProps } from '@/features/analytics/props/analytics.props';

export default function AnalyticsTopAccounts({
  organizationId: organizationIdProp,
}: AnalyticsTopAccountsProps) {
  const translateText = useTranslations('pages.analytics.accounts');

  const translate = useTranslations('pages.analytics.accounts');
  const { href } = useOrgUrl();
  const scope = useCollectionScope();
  const brandId = scope.brandId;
  const organizationId = organizationIdProp ?? scope.organizationId;
  // The brand context resolves the org id asynchronously. Fetching before it
  // lands puts `organizationId=` on the wire and the query DTO rejects it.
  const isFetchReady =
    Boolean(organizationIdProp) || isCollectionFetchReady(scope);
  const accountsQuery = useAuthedQuery({
    enabled: isFetchReady,
    queryFn: async (service) => {
      try {
        const { startDate, endDate } = getDateRangeWithDefaults();
        const data = (await service.getTopAccounts({
          brandId: brandId || undefined,
          endDate,
          metric: AnalyticsMetric.VIEWS,
          organizationId,
          startDate,
        })) as { accounts?: IAccountAnalytics[] };
        return data.accounts ?? [];
      } catch (error) {
        logger.error('Failed to fetch top accounts analytics', error);
        throw error;
      }
    },
    queryKey: ['analytics', 'top-accounts', organizationId, brandId ?? null],
    service: (token: string) => AnalyticsService.getInstance(token),
  });
  const accounts = accountsQuery.data ?? [];

  if (!isFetchReady || accountsQuery.isPending) {
    return (
      <WorkspaceSurface
        data-testid="analytics-top-accounts"
        density="compact"
        flush
        isLoading
        loadingLabel={translate('topAccounts')}
        loadingRows={{ count: 3, size: 'single' }}
        title={translate('topAccounts')}
      >
        {null}
      </WorkspaceSurface>
    );
  }

  if (accounts.length === 0) {
    return null;
  }

  return (
    <WorkspaceSurface
      data-testid="analytics-top-accounts"
      actions={
        <Button asChild variant={ButtonVariant.GHOST}>
          <Link href={href(APP_ROUTES.ANALYTICS.ACCOUNTS)}>
            {translateText('viewAll')}
          </Link>
        </Button>
      }
      density="compact"
      flush
      title={translate('topAccounts')}
    >
      <div>
        {accounts.map((account) => {
          const views = account.metrics.find(
            (item) => item.metric === AnalyticsMetric.VIEWS,
          );
          return (
            <ListRow
              key={account.identity.credentialId}
              density="compact"
              href={href(
                `${APP_ROUTES.ANALYTICS.ACCOUNTS}/${account.identity.credentialId}`,
              )}
              title={
                <ConnectedAccount
                  account={{
                    avatarUrl: account.identity.externalAvatar,
                    handle: account.identity.externalHandle,
                    name:
                      account.identity.label || account.identity.externalName,
                    platform: account.identity.platform,
                  }}
                  size="sm"
                />
              }
              trailing={
                <span className="text-sm text-foreground/60">
                  {views?.availability === 'observed' && views.change !== null
                    ? formatCompactNumberIntl(views.change)
                    : 'Unavailable'}
                </span>
              }
            />
          );
        })}
      </div>
    </WorkspaceSurface>
  );
}
