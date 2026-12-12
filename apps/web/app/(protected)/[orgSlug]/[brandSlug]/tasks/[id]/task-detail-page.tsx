'use client';

import { APP_ROUTES } from '@genfeedai/contracts/constants';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import { SkeletonCard } from '@ui/display/skeleton/skeleton';
import Container from '@ui/layout/container/Container';
import { EmptyState } from '@ui/primitives/empty-state';
import { ArrowLeft, TriangleAlert } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import TaskDetailView from '@/features/tasks/components/task-detail/task-detail-view';
import { useTaskDetail } from '@/features/tasks/hooks/use-task-detail';
import type { UseTaskDetailParams } from '@/features/tasks/props/task-detail.props';

/** The task on its own page: the same content as the modal, laid out wide. */
export default function TaskDetailPage({
  issueId,
  useIdentifier = false,
}: UseTaskDetailParams) {
  const translate = useTranslations('pages.tasks.detail');
  const { href } = useOrgUrl();
  const model = useTaskDetail({ issueId, useIdentifier });
  const { task } = model;

  return (
    <Container label={task?.title ?? translate('fallbackTitle')}>
      <div className="mb-4">
        <Link
          className="inline-flex items-center gap-1 text-xs text-muted-foreground transition-colors hover:text-foreground"
          href={href(APP_ROUTES.WORKSPACE.TASKS)}
        >
          <ArrowLeft aria-hidden="true" className="size-3.5" />
          {translate('backToTasks')}
        </Link>
      </div>
      {model.isLoading ? (
        <div className="space-y-4" data-testid="task-detail-loading">
          <SkeletonCard showImage={false} />
          <SkeletonCard showImage={false} />
        </div>
      ) : task ? (
        <TaskDetailView layout="page" model={model} />
      ) : (
        <EmptyState
          icon={TriangleAlert}
          surface="card"
          title={translate('notFound')}
        />
      )}
    </Container>
  );
}
