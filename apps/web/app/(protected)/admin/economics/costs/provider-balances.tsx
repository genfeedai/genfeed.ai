'use client';

import { ButtonVariant } from '@genfeedai/contracts';
import type { IProviderBalance } from '@genfeedai/contracts/interfaces';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import type { TableColumn } from '@props/ui/display/table.props';
import { AdminEconomicsService } from '@services/admin/economics.service';
import { useQuery } from '@tanstack/react-query';
import AppTable from '@ui/display/table/Table';
import TableRowSummary from '@ui/display/table/TableRowSummary';
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from '@ui/primitives/accordion';
import { Badge } from '@ui/primitives/badge';
import { Button } from '@ui/primitives/button';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@ui/primitives/popover';
import { ChevronDown, ExternalLink } from 'lucide-react';
import NextLink from 'next/link';
import { useTranslations } from 'next-intl';
import { useRef } from 'react';
import { WorkspaceSurface } from '@/components/overview/WorkspaceSurface';
import { formatCount, formatUsd } from '../economics-report.util';

const billingPages: Record<IProviderBalance['provider'], string> = {
  fal: 'https://fal.ai/dashboard/billing',
  twitter: 'https://console.x.com',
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
};

const tones = {
  ok: 'success',
  low: 'warning',
  'out-of-credit': 'destructive',
  unavailable: 'secondary',
  error: 'warning',
} as const;

const priority = {
  'out-of-credit': 0,
  low: 1,
  error: 2,
  ok: 3,
  unavailable: 4,
} as const;

const healthyStatusSuffix = /(?: · )?Balance above threshold$/;
const stamp = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
  timeZone: 'UTC',
});
function formatStamp(value: string | null) {
  return value ? stamp.format(new Date(value)) : null;
}

export function useProviderBalances() {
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
    return query.refetch();
  };
  return {
    providers: query.data?.providers ?? [],
    error: query.error,
    isLoading: query.isLoading,
    isFetching: query.isFetching,
    reload,
  };
}

export default function ProviderBalances({
  balances,
}: {
  balances: ReturnType<typeof useProviderBalances>;
}) {
  const t = useTranslations('pages.adminEconomics.balances');
  const { providers, error, reload, isLoading } = balances;
  const active = providers
    .filter((row) => row.status !== 'unavailable')
    .sort((a, b) => priority[a.status] - priority[b.status]);
  const unavailable = providers.filter((row) => row.status === 'unavailable');
  const group = t('unavailableGroup', { count: unavailable.length });
  const checkedAt = providers
    .map((row) => row.checkedAt)
    .sort()
    .at(-1);
  const cell = 'normal-case tracking-normal px-2 sm:px-4 py-2.5';
  const columns: TableColumn<IProviderBalance>[] = [
    {
      key: 'name',
      header: t('provider'),
      className: cell,
      sortable: false,
      render: (row) => (
        <Button
          asChild
          className="inline-flex items-center gap-1.5 text-left"
          variant={ButtonVariant.UNSTYLED}
        >
          <NextLink
            href={billingPages[row.provider]}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={t('billing', { provider: row.name })}
          >
            {row.name}
            <ExternalLink
              aria-hidden="true"
              className="hidden size-3.5 sm:block"
            />
          </NextLink>
        </Button>
      ),
    },
    {
      key: 'balance',
      header: t('remaining'),
      className: `${cell} text-right tabular-nums`,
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
      className: `${cell} text-right sm:w-56`,
      sortable: false,
      render: (row) => {
        const stateLabel = t(`states.${row.status}`);
        const refusedSince =
          row.status === 'out-of-credit' && row.lastRefusalAt
            ? t('refusedSince', {
                time: stamp.format(
                  new Date(row.refusalSince ?? row.lastRefusalAt),
                ),
              })
            : null;
        const statusLabel = refusedSince ?? stateLabel;
        const badge = (
          <Badge variant={tones[row.status]}>
            {refusedSince ? (
              <>
                {/* A badge never wraps, and the full line is wider than a phone. */}
                <span className="sm:hidden">{stateLabel}</span>
                <span className="hidden sm:inline">{refusedSince}</span>
              </>
            ) : (
              stateLabel
            )}
          </Badge>
        );
        const reason =
          row.status === 'ok'
            ? row.reason.replace(healthyStatusSuffix, '') || null
            : row.reason;
        if (
          !reason &&
          !row.lastSuccessAt &&
          !row.lastRefusalAt &&
          row.estimatedSpendUsd === null
        )
          return badge;
        const label = t('details', { provider: row.name });
        return (
          <Popover>
            <PopoverTrigger asChild>
              <Button
                variant={ButtonVariant.UNSTYLED}
                ariaLabel={`${label}, ${statusLabel}`}
                className="inline-flex items-center gap-1"
                withWrapper={false}
              >
                {badge}
                <ChevronDown className="size-3.5" aria-hidden="true" />
              </Button>
            </PopoverTrigger>
            <PopoverContent align="end" aria-label={label} className="p-0">
              <TableRowSummary
                facts={[
                  { id: 'reason', label: row.name, value: reason },
                  {
                    id: 'success',
                    label: t('success'),
                    value: formatStamp(row.lastSuccessAt),
                  },
                  {
                    id: 'refusal',
                    label: t('refusal'),
                    value: formatStamp(row.lastRefusalAt),
                  },
                  {
                    id: 'spend',
                    label: t('spend'),
                    value:
                      row.estimatedSpendUsd === null
                        ? null
                        : formatUsd(row.estimatedSpendUsd),
                  },
                ]}
              />
            </PopoverContent>
          </Popover>
        );
      },
    },
  ];
  return (
    <WorkspaceSurface
      title={t('title')}
      description={
        checkedAt
          ? t('checked', { time: formatStamp(checkedAt) ?? '' })
          : undefined
      }
      framed={false}
      contentClassName="gap-1"
    >
      {active.length || isLoading || error || !unavailable.length ? (
        <AppTable<IProviderBalance>
          ariaLabel={t('title')}
          columns={columns}
          getRowKey={(row) => row.provider}
          items={active}
          error={error ? { title: t('error'), onRetry: reload } : undefined}
          isLoading={isLoading}
          emptyLabel={t('empty')}
        />
      ) : null}
      {unavailable.length ? (
        <Accordion type="single" collapsible>
          <AccordionItem value="unavailable">
            <AccordionTrigger className="text-sm">{group}</AccordionTrigger>
            <AccordionContent>
              <AppTable<IProviderBalance>
                ariaLabel={group}
                hideHeader
                columns={columns.filter((column) => column.key !== 'balance')}
                getRowKey={(row) => row.provider}
                items={unavailable}
              />
            </AccordionContent>
          </AccordionItem>
        </Accordion>
      ) : null}
    </WorkspaceSurface>
  );
}
