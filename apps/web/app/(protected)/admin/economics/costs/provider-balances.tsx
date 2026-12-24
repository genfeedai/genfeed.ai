'use client';

import ButtonRefresh from '@components/buttons/refresh/button-refresh/ButtonRefresh';
import { ButtonVariant } from '@genfeedai/contracts';
import type { IProviderBalance } from '@genfeedai/contracts/interfaces';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import type { TableColumn } from '@props/ui/display/table.props';
import { AdminEconomicsService } from '@services/admin/economics.service';
import { useQuery } from '@tanstack/react-query';
import AppTable from '@ui/display/table/Table';
import { Badge } from '@ui/primitives/badge';
import { Button } from '@ui/primitives/button';
import { ExternalLink } from 'lucide-react';
import NextLink from 'next/link';
import { useTranslations } from 'next-intl';
import { useRef } from 'react';
import { WorkspaceSurface } from '@/components/overview/WorkspaceSurface';
import { formatCount, formatUsd } from '../economics-report.util';

const billingPages: Record<IProviderBalance['provider'], string> = {
  fal: 'https://fal.ai/dashboard/billing',
  replicate: 'https://replicate.com/account/billing',
  heygen: 'https://platform.heygen.com/billing',
  elevenlabs: 'https://elevenlabs.io/app/subscription',
  openrouter: 'https://openrouter.ai/settings/credits',
  beatapi: 'https://beatapi.io/dashboard/billing',
  crun: 'https://crun.ai/pricing',
  hedra: 'https://www.hedra.com/develop/billing',
  leonardoai: 'https://app.leonardo.ai/api-access',
  mureka: 'https://platform.mureka.ai/console',
  twilio:
    'https://console.twilio.com/us1/billing/manage-billing/billing-overview',
  giphy: 'https://developers.giphy.com/dashboard/',
  anthropic: 'https://platform.claude.com/settings/billing',
  apify: 'https://console.apify.com/billing',
  argil: 'https://app.argil.ai/?workspaceSettingsModalOpen=true',
  fliq: 'https://letsfliq.com/app/billing',
  higgsfield: 'https://console.higgsfield.ai/billing',
  klingai: 'https://app.klingai.com/global/dev/pricing',
  newsapi: 'https://newsapi.org/account',
  openai: 'https://platform.openai.com/settings/organization/billing/overview',
  opuspro: 'https://www.opus.pro/pricing',
  typesafe: 'https://console.typesafe.ai/settings/billing',
  unipile: 'https://dashboard.unipile.com/billing',
};

const tones = {
  ok: 'success',
  low: 'warning',
  'out-of-credit': 'destructive',
  unavailable: 'secondary',
  error: 'warning',
} as const;

const stamp = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
  timeZone: 'UTC',
});
function formatStamp(value: string | null) {
  return value ? stamp.format(new Date(value)) : '—';
}

export default function ProviderBalances() {
  const t = useTranslations('pages.adminEconomics.balances');
  const getService = useAuthedService((token: string) =>
    AdminEconomicsService.getInstance(token),
  );
  const refresh = useRef(false);
  const query = useQuery({
    queryKey: ['admin-economics', 'provider-balances'],
    queryFn: async ({ signal }) => {
      const force = refresh.current;
      refresh.current = false;
      return (await getService()).getProviderBalances(force, signal);
    },
    gcTime: 0,
    retry: false,
  });
  const reload = () => {
    refresh.current = true;
    void query.refetch();
  };
  const columns: TableColumn<IProviderBalance>[] = [
    {
      key: 'name',
      header: t('provider'),
      render: (row) => (
        <Button
          asChild
          className="inline-flex items-center gap-1.5 hover:underline"
          variant={ButtonVariant.UNSTYLED}
        >
          <NextLink
            href={billingPages[row.provider]}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={t('billing', { provider: row.name })}
          >
            {row.name}
            <ExternalLink aria-hidden="true" className="size-3.5" />
          </NextLink>
        </Button>
      ),
    },
    {
      key: 'balance',
      header: t('remaining'),
      sortable: false,
      render: ({ balance, unit }) =>
        balance === null || !unit
          ? '—'
          : unit === 'USD'
            ? formatUsd(balance)
            : unit === 'characters' || unit === 'credits' || unit === 'tokens'
              ? t(unit, { amount: formatCount(balance) })
              : `${formatCount(balance)} ${unit}`,
    },
    {
      key: 'status',
      header: t('status'),
      className: 'min-w-52 max-w-72 whitespace-normal',
      render: (row) => (
        <Badge variant={tones[row.status]}>{t(`states.${row.status}`)}</Badge>
      ),
      subtext: (row) => row.reason,
    },
    {
      key: 'checkedAt',
      header: t('checked'),
      render: (row) => formatStamp(row.checkedAt),
    },
    {
      key: 'lastSuccessAt',
      header: t('success'),
      render: (row) => formatStamp(row.lastSuccessAt),
    },
    {
      key: 'lastRefusalAt',
      header: t('refusal'),
      render: (row) => formatStamp(row.lastRefusalAt),
    },
    {
      key: 'estimatedSpendUsd',
      header: t('spend'),
      render: (row) =>
        row.estimatedSpendUsd === null ? '—' : formatUsd(row.estimatedSpendUsd),
    },
  ];
  return (
    <WorkspaceSurface
      title={t('title')}
      description={t('description')}
      className="mb-6"
      framed={false}
      actions={
        <ButtonRefresh
          label={t('refresh')}
          isRefreshing={query.isFetching}
          isDisabled={query.isFetching}
          onClick={reload}
        />
      }
    >
      <AppTable<IProviderBalance>
        ariaLabel={t('title')}
        columns={columns}
        getRowKey={(row) => row.provider}
        items={query.data?.providers ?? []}
        error={query.error ? { title: t('error'), onRetry: reload } : undefined}
        isLoading={query.isLoading}
        emptyLabel={t('empty')}
      />
    </WorkspaceSurface>
  );
}
