'use client';

import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { Badge } from '@ui/primitives/badge';
import { Button } from '@ui/primitives/button';
import { useTranslations } from 'next-intl';
import { RecordInspectorHeader } from '@/components/record-detail/RecordInspector';
import { useIsHrefAvailable } from '@/components/shell/use-available-rail-apps';
import type { WorkspaceTaskInspectorHeaderProps } from '@/features/workspace/props/workspace-task-inspector-header.props';
import { buildTaskLaunchHref } from '@/lib/navigation/operator-shell';
import {
  getTaskBadgeStatus,
  useTaskStatusLabel,
} from './workspace-task.helpers';

export function WorkspaceTaskInspectorHeader({
  isBusy,
  linkedIssueSummary,
  onApprove,
  onDismiss,
  onPlanNextSteps,
  onRequestChanges,
  showReviewActions,
  task,
  taskToolHref,
  taskToolLabel,
}: WorkspaceTaskInspectorHeaderProps) {
  const statusLabel = useTaskStatusLabel(task);
  const translate = useTranslations('pages.workspaceOverview.actions');
  const isHrefAvailable = useIsHrefAvailable();
  const writeHref = buildTaskLaunchHref(task, 'write');
  // Planning next steps opens the task in the Agent app.
  const isAgentAvailable = isHrefAvailable(writeHref);
  const generateHref = buildTaskLaunchHref(task, 'generate');
  const editorHref = buildTaskLaunchHref(task, 'editor');
  const automationHref = buildTaskLaunchHref(task, 'automation');
  const planNextSteps = {
    id: 'plan-next-steps',
    isDisabled: isBusy,
    label: translate('planNextSteps'),
    onSelect: () => void onPlanNextSteps(task),
  };
  const reviewActions = showReviewActions
    ? [
        {
          id: 'request-changes',
          isDisabled: isBusy,
          label: translate('requestChanges'),
          onSelect: () => void onRequestChanges(task.id),
        },
        ...(isAgentAvailable ? [planNextSteps] : []),
      ]
    : [];
  const openLinks = [
    { href: writeHref, id: 'write', label: translate('openInWrite') },
    { href: generateHref, id: 'generate', label: translate('openInGenerate') },
    { href: editorHref, id: 'editor', label: translate('openInEditor') },
    {
      href: automationHref,
      id: 'automation',
      label: translate('openInAutomation'),
    },
  ].filter((link) => isHrefAvailable(link.href));

  return (
    <RecordInspectorHeader
      badges={
        <>
          <Badge status={getTaskBadgeStatus(task)}>{statusLabel}</Badge>
          <Badge variant="secondary">{task.outputType}</Badge>
          {task.identifier ? (
            <Badge variant="secondary">{task.identifier}</Badge>
          ) : null}
          {task.executionPathUsed ? (
            <Badge variant="secondary">
              {task.executionPathUsed.replaceAll('_', ' ')}
            </Badge>
          ) : null}
        </>
      }
      description={task.request}
      isBusy={isBusy}
      menuGroups={[
        [
          ...reviewActions,
          {
            id: 'dismiss',
            isDisabled: isBusy,
            label: translate('dismiss'),
            onSelect: () => void onDismiss(task.id),
          },
        ],
        [
          ...openLinks,
          ...(linkedIssueSummary.href
            ? [
                {
                  href: linkedIssueSummary.href,
                  id: 'issue',
                  label: translate('openIssue'),
                },
              ]
            : []),
          ...(isHrefAvailable(taskToolHref)
            ? [{ href: taskToolHref, id: 'tool', label: taskToolLabel }]
            : []),
        ],
      ]}
      primaryAction={
        showReviewActions || isAgentAvailable ? (
          <Button
            size={ButtonSize.SM}
            variant={ButtonVariant.DEFAULT}
            disabled={isBusy}
            onClick={() =>
              void (showReviewActions
                ? onApprove(task.id)
                : onPlanNextSteps(task))
            }
          >
            {showReviewActions
              ? translate('approve')
              : translate('planNextSteps')}
          </Button>
        ) : null
      }
      title={task.title}
    />
  );
}
