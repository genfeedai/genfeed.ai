import type { AgentThreadShareActionDialogProps } from '@/components/workspace-shell/props/agent-threads-panel.props';
import { useAgentThreadShares } from '@/components/workspace-shell/use-agent-thread-shares';
import AgentThreadShareDialog from './AgentThreadShareDialog';

/** The share dialog opened from a row: it reads the thread's access as it opens. */
export default function AgentThreadShareActionDialog({
  apiService,
  isMembersFailed,
  isMembersLoading,
  members,
  onClose,
  onRetryMembers,
  thread,
}: AgentThreadShareActionDialogProps) {
  const access = useAgentThreadShares(apiService, thread.id, true);
  return (
    <AgentThreadShareDialog
      access={access}
      apiService={apiService}
      isMembersFailed={isMembersFailed}
      isMembersLoading={isMembersLoading}
      isOpen
      members={members}
      onAccessConfirmed={access.confirm}
      onAccessUnverified={access.markUnverified}
      onOpenChange={(isOpen) => {
        if (!isOpen) {
          onClose();
        }
      }}
      onRetryAccess={access.retry}
      onRetryMembers={onRetryMembers}
      thread={thread}
    />
  );
}
