import MotionProjectView from '@app/(protected)/[orgSlug]/[brandSlug]/motion/components/MotionProjectView';
import ConversationOutputPage from '@/components/side-panel/ConversationOutputPage';
import type { StudioProjectPageProps } from '@/props/pages/page.props';

/**
 * An open project: the conversation, with the project in the side panel. The id
 * comes from the request: the first in-app navigation can leave the client's
 * route params on the prerendered shell's placeholder until a reload.
 */
export default async function MotionProjectRoute({
  params,
}: StudioProjectPageProps) {
  const { projectId } = await params;
  return (
    <ConversationOutputPage>
      <MotionProjectView projectId={projectId} />
    </ConversationOutputPage>
  );
}
