'use client';

import TaskDetailPage from '@app/(protected)/[orgSlug]/[brandSlug]/tasks/[id]/task-detail-page';

import { useRouteParams } from '@genfeedai/hooks/navigation/use-route-params';
import { readRouteParam } from '@/lib/route-params';

export default function IssueDetailRoute() {
  const params = useRouteParams<{ id: string }>();
  const id = readRouteParam(params.id);

  return <TaskDetailPage issueId={id} useIdentifier={id.includes('-')} />;
}
