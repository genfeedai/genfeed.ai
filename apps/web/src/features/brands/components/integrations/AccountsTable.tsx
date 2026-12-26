'use client';

import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import type { AccountHealthSummary } from '@genfeedai/contracts/interfaces';
import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import type { BrandDetailSocialConnection } from '@genfeedai/props/pages/brand-detail.props';
import type {
  AccountRow,
  AccountRowStatus,
  AccountsTableProps,
} from '@props/pages/brand-integrations.props';
import type { TableColumn } from '@props/ui/display/table.props';
import AppTable from '@ui/display/table/Table';
import { Button } from '@ui/primitives/button';
import { ChevronDown, Link2, Plus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';
import AccountCell from './AccountCell';
import AccountRowDetail from './AccountRowDetail';
import { getConnectionLabel } from './account-connection-status.util';
import { getAccountRowStatus } from './account-row-status.util';

const STATUS_DOT_CLASS_NAMES = {
  attention: 'bg-warning',
  neutral: 'bg-muted-foreground',
  ready: 'bg-success',
} as const satisfies Record<AccountRowStatus['tone'], string>;

function compareRows(left: AccountRow, right: AccountRow): number {
  return (
    Number(right.status.tone === 'attention') -
      Number(left.status.tone === 'attention') ||
    left.connection.platform.localeCompare(right.connection.platform) ||
    getConnectionLabel(left.connection).localeCompare(
      getConnectionLabel(right.connection),
    )
  );
}

function withLiveHealth(
  connection: BrandDetailSocialConnection,
  accountHealth: AccountHealthSummary[],
): BrandDetailSocialConnection {
  return {
    ...connection,
    accountHealth:
      accountHealth.find(
        (summary) => summary.credentialId === connection.credentialId,
      ) ?? connection.accountHealth,
  };
}

/**
 * A brand's accounts, all platforms, one row each: who it is and whether it can
 * publish, in a few words. Accounts that need something come first. A row opens
 * in place on what to do next, its checks and its actions.
 */
export default function AccountsTable({
  accountHealth,
  connections,
  onConnectAccount,
  onGoLive,
  onOpenSettings,
  onReconnect,
  readiness,
  reconnectingCredentialId,
  unavailablePlatforms,
}: AccountsTableProps) {
  const translate = useTranslations('pages.brandSocialMedia');
  const [openCredentialId, setOpenCredentialId] = useState<string | null>(null);

  const rows = useMemo<AccountRow[]>(
    () =>
      connections
        .map((source) => {
          const connection = withLiveHealth(source, accountHealth);
          const context = readiness.contexts[connection.credentialId];
          const hasReadinessFailed = readiness.failedCredentialIds.includes(
            connection.credentialId,
          );
          return {
            connection,
            context,
            hasReadinessFailed,
            status: getAccountRowStatus({
              connection,
              hasReadinessFailed,
              readiness: context?.readiness,
            }),
          };
        })
        .sort(compareRows),
    [accountHealth, connections, readiness],
  );
  const attentionCount = rows.filter(
    (row) => row.status.tone === 'attention',
  ).length;

  const toggle = ({ connection }: AccountRow) =>
    setOpenCredentialId((current) =>
      current === connection.credentialId ? null : connection.credentialId,
    );

  const columns: TableColumn<AccountRow>[] = [
    {
      header: translate('accountsTableAccount'),
      key: 'account',
      render: ({ connection }) => <AccountCell connection={connection} />,
    },
    {
      className: 'w-px whitespace-nowrap',
      header: translate('accountsTableStatus'),
      key: 'status',
      render: ({ status }) => (
        <span className="inline-flex items-center gap-2 text-sm">
          <span
            aria-hidden="true"
            className={cn(
              'size-1.5 shrink-0 rounded-full',
              STATUS_DOT_CLASS_NAMES[status.tone],
            )}
          />
          {translate(status.label)}
        </span>
      ),
      sortable: false,
    },
    {
      className: 'w-px',
      header: '',
      key: 'toggle',
      render: (row) => {
        const isOpen = openCredentialId === row.connection.credentialId;
        return (
          <Button
            aria-expanded={isOpen}
            ariaLabel={translate('readiness.showDetails', {
              account: getConnectionLabel(row.connection),
            })}
            icon={
              <ChevronDown
                aria-hidden="true"
                className={cn('size-4', isOpen && 'rotate-180')}
              />
            }
            onClick={(event) => {
              event.stopPropagation();
              toggle(row);
            }}
            size={ButtonSize.ICON}
            variant={ButtonVariant.GHOST}
            withWrapper={false}
          />
        );
      },
      sortable: false,
    },
  ];

  return (
    <div className="flex flex-col gap-3">
      {rows.length > 0 ? (
        <p className="text-sm text-muted-foreground">
          {translate('readiness.summary', { count: rows.length })}
          {attentionCount > 0
            ? `, ${translate('readiness.needsAttention', { count: attentionCount })}`
            : null}
        </p>
      ) : null}
      <AppTable<AccountRow>
        ariaLabel={translate('connectedAccounts')}
        columns={columns}
        empty={{
          action: {
            icon: Plus,
            label: translate('connectAccount'),
            onClick: onConnectAccount,
          },
          description: translate('emptyAccountsDescription'),
          icon: Link2,
          title: translate('emptyAccountsTitle'),
        }}
        getRowKey={({ connection }) => connection.credentialId}
        hideHeader
        items={rows}
        onRowClick={toggle}
        renderExpandedRow={(row) =>
          openCredentialId === row.connection.credentialId ? (
            <AccountRowDetail
              connection={row.connection}
              context={row.context}
              hasReadinessFailed={row.hasReadinessFailed}
              isReconnectDisabled={
                unavailablePlatforms.has(row.connection.platform) ||
                reconnectingCredentialId === row.connection.credentialId
              }
              isReconnecting={
                reconnectingCredentialId === row.connection.credentialId
              }
              onGoLive={onGoLive}
              onOpenSettings={onOpenSettings}
              onReconnect={onReconnect}
            />
          ) : undefined
        }
      />
    </div>
  );
}
