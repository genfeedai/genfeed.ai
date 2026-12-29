'use client';

import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import type { TableColumn } from '@props/ui/display/table.props';
import CollectionItemActions from '@ui/collection/CollectionItemActions';
import AppTable from '@ui/display/table/Table';
import { Button } from '@ui/primitives/button';
import { formatDistanceToNow } from 'date-fns';
import { Bot, CirclePlay, MessageSquare, Workflow } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useMemo } from 'react';
import type {
  ScheduledItem,
  ScheduledItemActionsProps,
  ScheduledItemProps,
  ScheduledTableProps,
} from '@/features/automation/props/scheduled.props';
import ScheduledInspector from './ScheduledInspector';
import { formatScheduledTime } from './scheduled-items';
import {
  describeScheduledCadence,
  ScheduledStatusBadge,
} from './scheduled-presentation';
import { useScheduledActions } from './use-scheduled-actions';

const KIND_ICONS = {
  agent: Bot,
  conversation: MessageSquare,
  workflow: Workflow,
} as const;

/** What a schedule is called and what it starts. */
export function ScheduledNameCell({ item }: ScheduledItemProps) {
  const translate = useTranslations('pages.automation.scheduled');
  const Icon = KIND_ICONS[item.kind];

  return (
    <div className="flex min-w-0 items-center gap-3">
      <Icon aria-hidden="true" className="size-4 shrink-0 text-foreground/60" />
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
}

function ScheduledRowActions(props: ScheduledItemActionsProps) {
  const { item, onRunNow } = props;
  const translate = useTranslations('pages.automation.scheduled');

  return (
    <CollectionItemActions
      overflow={useScheduledActions(props)}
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
  const translate = useTranslations('pages.automation.scheduled');

  const columns = useMemo<TableColumn<ScheduledItem>[]>(
    () => [
      {
        className: 'w-full min-w-48 max-w-0',
        header: translate('columns.schedule'),
        key: 'name',
        render: (item) => <ScheduledNameCell item={item} />,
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
        getTitle: (item) => item.name,
        hasOwnTitle: true,
        kind: 'task',
        render: (item) => (
          <ScheduledInspector
            item={item}
            onEditConversation={onEditConversation}
            onEditWorkflowSchedule={onEditWorkflowSchedule}
            onRunNow={onRunNow}
            onToggle={onToggle}
          />
        ),
      }}
    />
  );
}
