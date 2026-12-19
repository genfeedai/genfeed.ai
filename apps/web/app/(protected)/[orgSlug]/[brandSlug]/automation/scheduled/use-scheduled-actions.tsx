'use client';

import type { CollectionOverflowAction } from '@props/ui/collection/collection.props';
import { CirclePause, Pencil, Play } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { ScheduledItemActionsProps } from '@/features/automation/props/scheduled.props';
import { useScheduledItemHref } from './scheduled-presentation';

/** The actions a schedule offers besides Run now, shared by its row and its panel. */
export function useScheduledActions({
  item,
  onEditConversation,
  onEditWorkflowSchedule,
  onToggle,
}: Omit<ScheduledItemActionsProps, 'onRunNow'>): CollectionOverflowAction[] {
  const translate = useTranslations('common.automation.scheduled');
  const itemHref = useScheduledItemHref();
  const isPaused = item.status === 'paused';
  const ToggleIcon = isPaused ? Play : CirclePause;
  const edit = {
    icon: <Pencil className="size-4" />,
    id: 'edit-schedule',
    label: translate('editSchedule'),
  };
  // A workflow's and a conversation's cadence are edited in their dialogs; an agent's lives on its page.
  const agentHref = item.kind === 'agent' ? itemHref(item) : undefined;

  return [
    agentHref
      ? { ...edit, href: agentHref }
      : {
          ...edit,
          onSelect: () =>
            item.kind === 'workflow'
              ? onEditWorkflowSchedule(item.id)
              : onEditConversation(item.id),
        },
    {
      icon: <ToggleIcon className="size-4" />,
      id: 'toggle',
      label: translate(isPaused ? 'resume' : 'pause'),
      onSelect: () => {
        void onToggle(item);
      },
    },
  ];
}
