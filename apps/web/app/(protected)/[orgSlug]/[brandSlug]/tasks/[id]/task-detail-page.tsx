'use client';

import { useRegisterBreadcrumbLeaf } from '@genfeedai/contexts/ui/breadcrumb-leaf-context';
import { SkeletonCard } from '@ui/display/skeleton/skeleton';
import Container from '@ui/layout/container/Container';
import { EmptyState } from '@ui/primitives/empty-state';
import { TriangleAlert } from 'lucide-react';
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
  const model = useTaskDetail({ issueId, useIdentifier });
  const { task } = model;
  useRegisterBreadcrumbLeaf(issueId, task?.title);

  return (
    <Container label={task?.title ?? translate('fallbackTitle')}>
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
