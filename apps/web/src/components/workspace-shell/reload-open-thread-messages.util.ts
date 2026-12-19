import { type AgentApiService, useAgentChatStore } from '@genfeedai/agent';
import { AGENT_MESSAGE_PAGE_SIZE } from '@genfeedai/agent/constants/agent-message-pagination.constant';
import { logger } from '@services/core/logger.service';

/**
 * Re-reads the conversation on screen after something outside the composer
 * changed it, such as a hand-off sent or answered. A thread that is not the one
 * on screen needs nothing: it loads its messages when it opens.
 */
export async function reloadOpenThreadMessages(
  apiService: Pick<AgentApiService, 'getMessagesPage'>,
  threadId: string,
): Promise<void> {
  const isOnScreen = () =>
    useAgentChatStore.getState().activeThreadId === threadId;
  if (!isOnScreen()) {
    return;
  }
  try {
    const page = await apiService.getMessagesPage(threadId, {
      limit: AGENT_MESSAGE_PAGE_SIZE,
    });
    if (isOnScreen()) {
      useAgentChatStore.getState().setMessagesPage(page);
    }
  } catch (error) {
    // The change itself went through; the next load shows it.
    logger.error('Failed to refresh the open thread', error);
  }
}
