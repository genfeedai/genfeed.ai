import ConversationOutputPage from '@/components/side-panel/ConversationOutputPage';
import TurboProjectPage from '@/features/workflows/pages/turbo/TurboProjectPage';
import type { StudioProjectPageProps } from '@/props/pages/page.props';

/**
 * An open project: the conversation, with the project in the side panel. The id
 * comes from the request: the first in-app navigation can leave the client's
 * route params on the prerendered shell's placeholder until a reload.
 */
export default async function StudioTurboProjectRoute({
  params,
}: StudioProjectPageProps) {
  const { projectId } = await params;
  return (
    <ConversationOutputPage>
      <TurboProjectPage key={projectId} projectId={projectId} />
    </ConversationOutputPage>
  );
}
