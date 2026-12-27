import { AGENT_EXTERNAL_RUNTIME_THREAD_SOURCE } from '@genfeedai/contracts/constants/agent-external-runtime.constant';
import type {
  IDesktopCliAgentTurnRequest,
  IDesktopCloudAgentThread,
} from '@genfeedai/contracts/desktop';

const WHITESPACE_RUNS_PATTERN = /\s+/g;

export interface CliAgentThreadClient {
  createAgentThread(input: {
    brandId: string | null;
    modelChoices?: IDesktopCliAgentTurnRequest['modelChoices'];
    organizationId?: string | null;
    runtimeKey: IDesktopCliAgentTurnRequest['runtimeKey'];
    source: string;
    title: string;
  }): Promise<IDesktopCloudAgentThread>;
  getAgentThread(threadId: string): Promise<IDesktopCloudAgentThread>;
}

/**
 * The thread a turn runs in. A new one that another thread asked for belongs
 * to the organization of that thread, wherever the member works by now.
 */
export async function openCliAgentThread(
  cloud: CliAgentThreadClient,
  request: IDesktopCliAgentTurnRequest,
): Promise<IDesktopCloudAgentThread> {
  if (request.threadId) return cloud.getAgentThread(request.threadId);

  const parent = request.parentThreadId
    ? await cloud.getAgentThread(request.parentThreadId)
    : null;
  return cloud.createAgentThread({
    brandId: request.brandId ?? null,
    ...(parent ? { organizationId: parent.organizationId } : {}),
    ...(request.modelChoices ? { modelChoices: request.modelChoices } : {}),
    runtimeKey: request.runtimeKey,
    source: AGENT_EXTERNAL_RUNTIME_THREAD_SOURCE,
    title: request.prompt.replace(WHITESPACE_RUNS_PATTERN, ' ').slice(0, 60),
  });
}
