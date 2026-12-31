'use client';

import TaskDetailPage from '@app/(protected)/[orgSlug]/[brandSlug]/tasks/[id]/task-detail-page';

import { useRouteParams } from '@genfeedai/hooks/navigation/use-route-params';
import WorkspacePagePending from '@/components/shell/workspace-frame-skeleton/WorkspacePagePending';
import { readRouteParam } from '@/lib/route-params';

export default function IssueDetailRoute() {
  const params = useRouteParams<{ id: string }>();
  const id = readRouteParam(params.id);

  // The prerendered shell has no id yet: ask for nothing until it is known.
  if (!id) {
    return <WorkspacePagePending />;
  }

  return <TaskDetailPage issueId={id} useIdentifier={id.includes('-')} />;
}
