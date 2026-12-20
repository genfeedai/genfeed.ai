import { findUiActionState } from '@genfeedai/agent/hooks/agent-chat-container.ui-actions';
import type { AgentThreadUiActionState } from '@genfeedai/agent/models/agent-chat.model';
import { useAgentChatStore } from '@genfeedai/agent/stores/agent-chat.store';

/**
 * The generate and decline a generation card's source last ran, from the
 * thread's ui-action states — so a remount mid-run still shows it running, and
 * its settlement lands whether or not this instance started it.
 */
export function useGenerationCardRuns(
  sourceActionId: string,
  threadId: string | null,
): {
  declineRun: AgentThreadUiActionState | undefined;
  generateRun: AgentThreadUiActionState | undefined;
} {
  const states = useAgentChatStore((s) =>
    threadId ? s.uiActionStatesByThread[threadId] : undefined,
  );
  const payload = { sourceActionId };
  return {
    declineRun: findUiActionState(states, 'decline_generate_media', payload),
    generateRun: findUiActionState(states, 'confirm_generate_media', payload),
  };
}
