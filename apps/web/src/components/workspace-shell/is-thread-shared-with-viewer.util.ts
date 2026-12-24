import type { AgentThread } from '@genfeedai/agent/models/agent-chat.model';
import { AgentThreadAccessLevel } from '@genfeedai/contracts/enums';

/** A thread is the viewer's own unless a share reaches them. */
export function isThreadSharedWithViewer(
  thread: Pick<AgentThread, 'accessLevel'>,
): boolean {
  return (
    thread.accessLevel !== undefined &&
    thread.accessLevel !== AgentThreadAccessLevel.OWNER
  );
}
