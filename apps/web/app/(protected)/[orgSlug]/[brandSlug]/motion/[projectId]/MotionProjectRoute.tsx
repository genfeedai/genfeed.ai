'use client';

import MotionProjectView from '@app/(protected)/[orgSlug]/[brandSlug]/motion/components/MotionProjectView';
import { useRouteParams } from '@genfeedai/hooks/navigation/use-route-params';
import ConversationOutputPage from '@/components/side-panel/ConversationOutputPage';
import { readRouteParam } from '@/lib/route-params';

/** An open project: the conversation, with the project in the side panel. */
export default function MotionProjectRoute() {
  const params = useRouteParams<{ projectId: string }>();
  const projectId = readRouteParam(params.projectId);
  return (
    <ConversationOutputPage>
      <MotionProjectView projectId={projectId} />
    </ConversationOutputPage>
  );
}
