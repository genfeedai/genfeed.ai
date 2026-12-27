import type { AgentThread } from '@genfeedai/agent/models/agent-chat.model';
import type { AgentApiService } from '@genfeedai/agent/services/agent-api.service';
import { AgentApiRequestError } from '@genfeedai/agent/services/agent-api-error';
import { forkDesktopStudioThread } from '@genfeedai/agent/stores/desktop-studio.store';
import {
  isDesktopForkError,
  serializeAgentError,
} from '@genfeedai/agent/utils/format-agent-error.util';
import { isAgentExternalRuntimeKey } from '@genfeedai/contracts/constants';

/**
 * Copies a thread. One that runs on this computer is forked through Desktop,
 * which also records the copy's local runtime and the thread it came from.
 */
export async function forkAgentThread(
  apiService: Pick<AgentApiService, 'branchThread' | 'getThread'>,
  thread: AgentThread,
): Promise<AgentThread> {
  const record = isAgentExternalRuntimeKey(thread.runtimeKey)
    ? await forkDesktopStudioThread({ parentThreadId: thread.id })
    : null;
  if (!record) return apiService.branchThread(thread.id);

  // The copy exists from here on, so failing to read it is not a failed fork.
  return apiService.getThread(record.childThreadId).catch(
    (): AgentThread => ({
      ...thread,
      attentionState: null,
      createdAt: record.createdAt,
      id: record.childThreadId,
      isPinned: false,
      pendingInputCount: 0,
      runStatus: 'idle',
      title: record.title,
      updatedAt: record.createdAt,
    }),
  );
}

/** Why a fork failed, in the form the error notices read. */
export function readForkError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  if (isDesktopForkError(message)) return message;
  return serializeAgentError({
    message: describeForkRequestError(error) ?? message,
    source: 'fork',
  });
}

function describeForkRequestError(error: unknown): string | undefined {
  if (!(error instanceof AgentApiRequestError)) return undefined;
  if (error.source === 'network' || error.status === 0) {
    return 'Genfeed could not be reached. Check your connection, then try again.';
  }
  if (error.status === 404) {
    return 'This conversation is no longer available. It may have been deleted, or it belongs to another organization.';
  }
  return error.detail;
}
