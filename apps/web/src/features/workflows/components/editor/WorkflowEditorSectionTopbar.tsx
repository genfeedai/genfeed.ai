'use client';

import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { SaveIndicator } from '@genfeedai/workflows/ui';
import { useWorkflowFileActions } from '@genfeedai/workflows/ui/hooks';
import {
  selectIsDirty,
  useUIStore,
  useWorkflowStore,
} from '@genfeedai/workflows/ui/stores';
import { NotificationsService } from '@services/core/notifications.service';
import SectionTopbar from '@ui/layout/section-topbar/SectionTopbar';
import SubbarControls from '@ui/layout/subbar-controls/SubbarControls';
import SubbarOverflowMenu from '@ui/layout/subbar-overflow-menu/SubbarOverflowMenu';
import { Badge } from '@ui/primitives/badge';
import { Button } from '@ui/primitives/button';
import {
  Archive,
  CalendarClock,
  Download,
  Keyboard,
  Pencil,
  Play,
  Upload,
} from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useCallback, useState } from 'react';
import { WorkflowRenameDialog } from '@/features/workflows/components/editor/WorkflowRenameDialog';
import type { WorkflowEditorSectionTopbarProps } from '@/features/workflows/props/workflow-page-topbar.props';
import { getLifecycleBadgeVariant } from '@/features/workflows/utils/status-helpers';

export function WorkflowEditorSectionTopbar({
  isRunning,
  isSaving,
  isUnsavedEmpty = false,
  lifecycle,
  onArchive,
  onPublish,
  onRename,
  onRun,
  onSchedule,
  title,
}: WorkflowEditorSectionTopbarProps) {
  const translate = useTranslations('common.automation.workflows.actions');
  const isDirty = useWorkflowStore(selectIsDirty);
  const openModal = useUIStore((state) => state.openModal);
  const notifyImportFailed = useCallback(() => {
    NotificationsService.getInstance().error(translate('importFailed'));
  }, [translate]);
  const { exportToFile, importFromFile } =
    useWorkflowFileActions(notifyImportFailed);
  const [isRenameOpen, setIsRenameOpen] = useState(false);
  const canArchive = lifecycle !== 'archived';
  const canPublish = lifecycle === 'draft' && !isUnsavedEmpty;
  const runUnavailableMessage = isUnsavedEmpty
    ? translate('runRequiresNodes')
    : null;
  const publishUnavailableMessage = isUnsavedEmpty
    ? translate('publishRequiresNodes')
    : lifecycle === 'published'
      ? translate('publishAlreadyPublished')
      : lifecycle === 'archived'
        ? translate('publishArchived')
        : null;

  return (
    <>
      <SectionTopbar
        className="shrink-0"
        title={title}
        overflow={
          <SubbarOverflowMenu
            actions={[
              {
                icon: <Pencil className="size-4" aria-hidden="true" />,
                id: 'rename',
                label: translate('rename'),
                onSelect: () => setIsRenameOpen(true),
              },
              {
                icon: <Download className="size-4" aria-hidden="true" />,
                id: 'export',
                label: translate('export'),
                onSelect: exportToFile,
              },
              {
                icon: <Upload className="size-4" aria-hidden="true" />,
                id: 'import',
                label: translate('import'),
                onSelect: importFromFile,
              },
              {
                icon: <Keyboard className="size-4" aria-hidden="true" />,
                id: 'shortcuts',
                label: translate('shortcuts'),
                onSelect: () => openModal('shortcutHelp'),
              },
              ...(canArchive
                ? [
                    {
                      icon: <Archive className="size-4" aria-hidden="true" />,
                      id: 'archive',
                      isDestructive: true,
                      label: translate('archive'),
                      onSelect: onArchive,
                    },
                  ]
                : []),
            ]}
            label={translate('menu')}
          />
        }
        actions={
          <SubbarControls
            secondaryActions={
              <>
                <SaveIndicator isDirty={isDirty} isSaving={isSaving} />
                <Badge
                  className="shrink-0"
                  variant={getLifecycleBadgeVariant(lifecycle)}
                >
                  {lifecycle}
                </Badge>
                {onSchedule ? (
                  <Button
                    ariaLabel={translate('schedule')}
                    className="shrink-0"
                    icon={<CalendarClock className="size-4" />}
                    onClick={onSchedule}
                    size={ButtonSize.SM}
                    tooltip={translate('scheduleTooltip')}
                    variant={ButtonVariant.SECONDARY}
                    withWrapper={false}
                  >
                    <span className="hidden xl:inline">
                      {translate('schedule')}
                    </span>
                  </Button>
                ) : null}
                <Button
                  aria-describedby={
                    publishUnavailableMessage
                      ? 'workflow-publish-unavailable-description'
                      : undefined
                  }
                  className="shrink-0"
                  disabled={!canPublish}
                  action="workflow.publish"
                  onClick={onPublish}
                  size={ButtonSize.SM}
                  tooltip={publishUnavailableMessage ?? undefined}
                  variant={ButtonVariant.SECONDARY}
                  withWrapper={false}
                >
                  {translate('publish')}
                </Button>
                {publishUnavailableMessage ? (
                  <span
                    className="sr-only"
                    id="workflow-publish-unavailable-description"
                  >
                    {publishUnavailableMessage}
                  </span>
                ) : null}
              </>
            }
            primaryAction={
              <>
                <Button
                  aria-describedby={
                    runUnavailableMessage
                      ? 'workflow-run-unavailable-description'
                      : undefined
                  }
                  className="shrink-0"
                  disabled={isRunning || isUnsavedEmpty}
                  data-testid="workflow-editor-run"
                  icon={<Play className="size-4" />}
                  onClick={onRun}
                  size={ButtonSize.SM}
                  tooltip={runUnavailableMessage ?? undefined}
                  variant={ButtonVariant.DEFAULT}
                  withWrapper={false}
                >
                  {isRunning ? translate('running') : translate('run')}
                </Button>
                {runUnavailableMessage ? (
                  <span
                    className="sr-only"
                    id="workflow-run-unavailable-description"
                  >
                    {runUnavailableMessage}
                  </span>
                ) : null}
              </>
            }
          />
        }
      />
      {isRenameOpen ? (
        <WorkflowRenameDialog
          onOpenChange={setIsRenameOpen}
          onRename={onRename}
        />
      ) : null}
    </>
  );
}
