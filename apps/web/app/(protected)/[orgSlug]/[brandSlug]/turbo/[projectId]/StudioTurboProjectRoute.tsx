'use client';

import { useRouteParams } from '@genfeedai/hooks/navigation/use-route-params';
import ConversationOutputPage from '@/components/side-panel/ConversationOutputPage';
import TurboProjectPage from '@/features/workflows/pages/turbo/TurboProjectPage';
import { readRouteParam } from '@/lib/route-params';

/** An open project: the conversation, with the project in the side panel. */
export default function StudioTurboProjectRoute() {
  const params = useRouteParams<{ projectId: string }>();
  const projectId = readRouteParam(params.projectId);
  return (
    <ConversationOutputPage>
      <TurboProjectPage key={projectId} projectId={projectId} />
    </ConversationOutputPage>
  );
}
