'use client';

import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import type { CollectionOverflowAction } from '@props/ui/collection/collection.props';
import type { TableColumn } from '@props/ui/display/table.props';
import CollectionItemActions from '@ui/collection/CollectionItemActions';
import AppTable from '@ui/display/table/Table';
import TableRowSummary from '@ui/display/table/TableRowSummary';
import { Badge } from '@ui/primitives/badge';
import { Button } from '@ui/primitives/button';
import { formatDistanceToNow } from 'date-fns';
import {
  Bot,
  CirclePause,
  CirclePlay,
  MessageSquare,
  Pencil,
  Play,
  Workflow,
} from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useMemo } from 'react';
import type {
  ScheduledItem,
  ScheduledTableProps,
} from '@/features/automation/props/scheduled.props';
import { describeCadence } from '@/features/workflows/components/schedule/schedule-cadence';
import { buildAgentThreadHref } from '@/lib/navigation/operator-shell';
import { formatScheduledTime } from './scheduled-items';

const KIND_ICONS = {
  agent: Bot,
  conversation: MessageSquare,
  workflow: Workflow,
} as const;

/** The `AgentRunFrequency` values, as keys of `common.automation.scheduled.frequency`. */
const FREQUENCY_KEYS: Readonly<Record<string, string>> = {
  daily: 'daily',
  every_6_hours: 'every6Hours',
  twice_daily: 'twiceDaily',
};

type Translate = ReturnType<typeof useTranslations>;

function describeScheduledCadence(
  item: ScheduledItem,
  translate: Translate,
): string {
  if (item.cadence.kind === 'cron') {
    return describeCadence(item.cadence.cron) ?? item.cadence.cron;
  }
  const { frequency } = item.cadence;
  const key = FREQUENCY_KEYS[frequency];
  return key ? translate(`frequency.${key}`) : frequency;
}

/** Where a row opens; a conversation that has not run yet has no thread to open. */
function useItemHref() {
  const { href } = useOrgUrl();
  return (item: ScheduledItem): string | undefined => {
    if (item.kind === 'conversation') {
      return item.threadId
        ? href(buildAgentThreadHref(item.threadId))
        : undefined;
    }
    return href(
      `${
        item.kind === 'workflow'
          ? APP_ROUTES.AUTOMATION.WORKFLOWS
          : APP_ROUTES.AUTOMATION.AGENTS
      }/${item.id}`,
    );
  };
}

function ScheduledStatusBadge({ item }: { item: ScheduledItem }) {
  const translate = useTranslations('common.automation.scheduled');
  return (
    <Badge status={item.status}>{translate(`status.${item.status}`)}</Badge>
  );
}

function ScheduledDetail({
  item,
  onRunNow,
  onToggle,
}: Pick<ScheduledTableProps, 'onRunNow' | 'onToggle'> & {
  item: ScheduledItem;
}) {
  const translate = useTranslations('common.automation.scheduled');
  const itemHref = useItemHref();
  const isPaused = item.status === 'paused';
  const nextRun = formatScheduledTime(item.nextRunAt, item.timezone);

  return (
    <TableRowSummary
      badges={<ScheduledStatusBadge item={item} />}
      facts={[
        {
          id: 'type',
          label: translate('detail.type'),
          value: translate(`kind.${item.kind}`),
        },
        {
          id: 'cadence',
          label: translate('detail.runs'),
          value: `${describeScheduledCadence(item, translate)} · ${item.timezone}`,
        },
        {
          id: 'next',
          label: translate('detail.nextRun'),
          value: nextRun ?? '-',
        },
        {
          id: 'last',
          label: translate('detail.lastRun'),
          value: item.lastRunAt
            ? formatDistanceToNow(new Date(item.lastRunAt), { addSuffix: true })
            : '-',
        },
      ]}
      openHref={itemHref(item)}
      openLabel={translate(`open.${item.kind}`)}
    >
      <div className="flex gap-2">
        <Button
          icon={<CirclePlay className="size-4" />}
          label={translate('runNow')}
          onClick={() => onRunNow(item)}
          size={ButtonSize.SM}
          variant={ButtonVariant.SECONDARY}
        />
        <Button
          icon={
            isPaused ? (
              <Play className="size-4" />
            ) : (
              <CirclePause className="size-4" />
            )
          }
          label={translate(isPaused ? 'resume' : 'pause')}
          onClick={() => onToggle(item)}
          size={ButtonSize.SM}
          variant={ButtonVariant.SECONDARY}
        />
      </div>
    </TableRowSummary>
  );
}

function ScheduledRowActions({
  item,
  onEditConversation,
  onEditWorkflowSchedule,
  onRunNow,
  onToggle,
}: Omit<ScheduledTableProps, 'isFiltered' | 'items'> & {
  item: ScheduledItem;
}) {
  const translate = useTranslations('common.automation.scheduled');
  const itemHref = useItemHref();
  const isPaused = item.status === 'paused';

  // A workflow's and a conversation's cadence are edited in their dialogs; an agent's lives on its page.
  const agentHref = item.kind === 'agent' ? itemHref(item) : undefined;
  const editAction: CollectionOverflowAction = agentHref
    ? {
        href: agentHref,
        icon: <Pencil className="size-4" />,
        id: 'edit-schedule',
        label: translate('editSchedule'),
      }
    : {
        icon: <Pencil className="size-4" />,
        id: 'edit-schedule',
        label: translate('editSchedule'),
        onSelect: () =>
          item.kind === 'workflow'
            ? onEditWorkflowSchedule(item.id)
            : onEditConversation(item.id),
      };
  const toggleAction: CollectionOverflowAction = {
    icon: isPaused ? (
      <Play className="size-4" />
    ) : (
      <CirclePause className="size-4" />
    ),
    id: 'toggle',
    label: translate(isPaused ? 'resume' : 'pause'),
    onSelect: () => {
      void onToggle(item);
    },
  };

  return (
    <CollectionItemActions
      overflow={[editAction, toggleAction]}
      primary={
        <Button
          icon={<CirclePlay className="size-4" />}
          label={translate('runNow')}
          onClick={() => onRunNow(item)}
          size={ButtonSize.SM}
          variant={ButtonVariant.SECONDARY}
        />
      }
    />
  );
}

/** The shared table, like Runs: a row opens its detail in the side panel. */
export default function ScheduledTable({
  isFiltered,
  items,
  onEditConversation,
  onEditWorkflowSchedule,
  onRunNow,
  onToggle,
}: ScheduledTableProps) {
  const translate = useTranslations('common.automation.scheduled');

  const columns = useMemo<TableColumn<ScheduledItem>[]>(
    () => [
      {
        className: 'w-full max-w-0',
        header: translate('columns.schedule'),
        key: 'name',
        render: (item) => {
          const Icon = KIND_ICONS[item.kind];
          return (
            <div className="flex min-w-0 items-center gap-3">
              <Icon
                aria-hidden="true"
                className="size-4 shrink-0 text-foreground/60"
              />
              <div className="min-w-0">
                <p className="truncate text-sm font-medium text-foreground">
                  {item.name}
                </p>
                <p className="truncate text-xs text-muted-foreground">
                  {translate(`kind.${item.kind}`)}
                </p>
              </div>
            </div>
          );
        },
        sortValue: (item) => item.name.toLowerCase(),
      },
      {
        className: 'w-48 whitespace-nowrap',
        header: translate('columns.cadence'),
        key: 'cadence',
        render: (item) => describeScheduledCadence(item, translate),
        sortable: false,
      },
      {
        className: 'w-32',
        header: translate('columns.status'),
        key: 'status',
        render: (item) => <ScheduledStatusBadge item={item} />,
      },
      {
        className: 'w-56 whitespace-nowrap text-right',
        header: translate('columns.nextRun'),
        key: 'nextRunAt',
        render: (item) => (
          <div>
            <p className="text-sm text-foreground">
              {formatScheduledTime(item.nextRunAt, item.timezone) ?? '-'}
            </p>
            <p className="text-xs text-muted-foreground">
              {item.lastRunAt
                ? translate('lastRun', {
                    time: formatDistanceToNow(new Date(item.lastRunAt), {
                      addSuffix: true,
                    }),
                  })
                : translate('neverRun')}
            </p>
          </div>
        ),
        sortValue: (item) => item.nextRunAt,
      },
    ],
    [translate],
  );

  return (
    <AppTable<ScheduledItem>
      ariaLabel={translate('title')}
      columns={columns}
      emptyLabel={translate(isFiltered ? 'emptyFiltered' : 'empty.title')}
      getRowKey={(item) => `${item.kind}-${item.id}`}
      items={items}
      renderRowActions={(item) => (
        <ScheduledRowActions
          item={item}
          onEditConversation={onEditConversation}
          onEditWorkflowSchedule={onEditWorkflowSchedule}
          onRunNow={onRunNow}
          onToggle={onToggle}
        />
      )}
      rowSidebar={{
        getId: (item) => `${item.kind}-${item.id}`,
        getSubtitle: (item) => translate(`kind.${item.kind}`),
        getTitle: (item) => item.name,
        kind: 'task',
        render: (item) => (
          <ScheduledDetail
            item={item}
            onRunNow={onRunNow}
            onToggle={onToggle}
          />
        ),
      }}
    />
  );
}
