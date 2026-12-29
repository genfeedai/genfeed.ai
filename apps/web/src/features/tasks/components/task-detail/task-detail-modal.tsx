'use client';

import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import { SkeletonCard } from '@ui/display/skeleton/skeleton';
import { Button } from '@ui/primitives/button';
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogHeader,
  DialogHeaderClose,
  DialogTitle,
} from '@ui/primitives/dialog';
import { EmptyState } from '@ui/primitives/empty-state';
import { ChevronDown, ChevronUp, ExternalLink } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useTaskDetail } from '@/features/tasks/hooks/use-task-detail';
import type { TaskDetailModalProps } from '@/features/tasks/props/task-detail.props';
import TaskDetailView from './task-detail-view';

/**
 * One task over the list, opened from `?taskId=` so a refresh, Back or a
 * shared link brings it back. It never opens another modal: every action in it
 * happens in place. Open as page leaves for the task's own route.
 */
export default function TaskDetailModal({
  neighbourIds,
  onClose,
  onOpenTask,
  taskId,
}: TaskDetailModalProps) {
  const translate = useTranslations('pages.tasks.detail');
  const { href } = useOrgUrl();
  const model = useTaskDetail({ issueId: taskId });
  const { task } = model;
  const pageHref = href(
    `${APP_ROUTES.WORKSPACE.TASKS}/${task?.identifier ?? taskId}`,
  );

  return (
    <Dialog
      onOpenChange={(isOpen) => {
        if (!isOpen) {
          onClose();
        }
      }}
      open
    >
      <DialogContent
        aria-describedby={undefined}
        className="h-[80dvh] gap-0 overflow-hidden p-0"
        data-testid="task-detail-modal"
        showCloseButton={false}
        size="xl"
      >
        <DialogHeader className="flex-row items-center gap-1 py-2 pl-5 pr-3">
          <DialogTitle className="mr-auto">
            {task?.identifier ?? translate('fallbackTitle')}
          </DialogTitle>
          <DialogHeaderClose />
        </DialogHeader>
        <div
          className="flex shrink-0 items-center gap-1 border-b border-border px-5 py-1.5"
          data-testid="task-detail-modal-toolbar"
        >
          <Button
            ariaLabel={translate('previous')}
            icon={<ChevronUp aria-hidden="true" className="size-4" />}
            isDisabled={!neighbourIds.previous}
            onClick={() =>
              neighbourIds.previous && onOpenTask(neighbourIds.previous)
            }
            size={ButtonSize.ICON}
            variant={ButtonVariant.GHOST}
          />
          <Button
            ariaLabel={translate('next')}
            icon={<ChevronDown aria-hidden="true" className="size-4" />}
            isDisabled={!neighbourIds.next}
            onClick={() => neighbourIds.next && onOpenTask(neighbourIds.next)}
            size={ButtonSize.ICON}
            variant={ButtonVariant.GHOST}
          />
          <Button
            ariaLabel={translate('openAsPage')}
            asChild
            size={ButtonSize.ICON}
            tooltip={translate('openAsPage')}
            variant={ButtonVariant.GHOST}
          >
            <Link href={pageHref}>
              <ExternalLink aria-hidden="true" className="size-4" />
            </Link>
          </Button>
        </div>
        <DialogBody className="flex" scrollable={false}>
          {model.isLoading ? (
            <div className="flex-1 p-6">
              <SkeletonCard />
            </div>
          ) : task ? (
            <TaskDetailView layout="modal" model={model} />
          ) : (
            <div className="flex-1 p-6">
              <EmptyState title={translate('notFound')} />
            </div>
          )}
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}
