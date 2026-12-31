'use client';

import { useRouteParams } from '@genfeedai/hooks/navigation/use-route-params';
import TemplateDetail from '@protected/content/templates/[id]/template-detail';
import WorkspacePagePending from '@/components/shell/workspace-frame-skeleton/WorkspacePagePending';
import { readRouteParam } from '@/lib/route-params';
import type { DetailPageProps } from '@/props/pages/page.props';

export default function TemplateDetailRoute() {
  const params = useRouteParams<Awaited<DetailPageProps['params']>>();
  const id = readRouteParam(params.id);

  // The prerendered shell has no id yet: ask for nothing until it is known.
  if (!id) {
    return <WorkspacePagePending />;
  }

  return <TemplateDetail templateId={id} />;
}
