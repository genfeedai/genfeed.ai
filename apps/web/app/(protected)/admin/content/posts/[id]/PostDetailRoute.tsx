'use client';

import { PageScope } from '@genfeedai/contracts';
import { useRouteParams } from '@genfeedai/hooks/navigation/use-route-params';
import WorkspacePagePending from '@/components/shell/workspace-frame-skeleton/WorkspacePagePending';
import PostDetail from '@/features/posts/detail/post-detail';
import { readRouteParam } from '@/lib/route-params';
import type { DetailPageProps } from '@/props/pages/page.props';

export default function PostDetailRoute() {
  const params = useRouteParams<Awaited<DetailPageProps['params']>>();
  const id = readRouteParam(params.id);

  // The prerendered shell has no id yet: ask for nothing until it is known.
  if (!id) {
    return <WorkspacePagePending />;
  }

  return <PostDetail postId={id} scope={PageScope.SUPERADMIN} />;
}
