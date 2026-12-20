import { readAgentThreadExternalRuntime } from '@api/collections/agent-threads/utils/agent-thread-external-runtime.util';
import { readAgentThreadModelChoices } from '@api/collections/agent-threads/utils/agent-thread-model-choices.util';
import type { ModelChoices } from '@genfeedai/contracts/constants';
import type { IAgentThreadExternalRuntime } from '@genfeedai/contracts/interfaces';

/**
 * Surfaces the parts of `config` a client may read as top-level fields, so the
 * thread serializer can expose them without exposing the whole config.
 */
export function withAgentThreadConfigFields<T extends { config?: unknown }>(
  thread: T,
): T & {
  externalRuntime: IAgentThreadExternalRuntime | null;
  modelChoices: ModelChoices;
} {
  return {
    ...thread,
    externalRuntime: readAgentThreadExternalRuntime(thread.config),
    modelChoices: readAgentThreadModelChoices(thread.config),
  };
}
