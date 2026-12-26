import type {
  AddMessageDto,
  AgentMessagesService,
} from '@api/collections/agent-messages/services/agent-messages.service';
import type { CreditsUtilsService } from '@api/collections/credits/services/credits.utils.service';
import type { PendingAgentReply } from '@api/services/agent-orchestrator/utils/agent-llm-round-reservation.util';
import type { OpenRouterChatCompletionResponse } from '@api/services/integrations/openrouter/dto/openrouter.dto';
import { traced } from '@libs/tracing/traced';

export function buildPersistedAgentResponseMetadata(
  metadata: Record<string, unknown>,
  creditsRemaining: number | undefined,
  runId: string | undefined,
  usage?: OpenRouterChatCompletionResponse['usage'],
): Record<string, unknown> {
  return {
    ...(creditsRemaining === undefined ? {} : { creditsRemaining }),
    ...metadata,
    ...(runId ? { runId } : {}),
    ...(usage
      ? {
          tokenUsage: {
            completion: usage.completion_tokens,
            prompt: usage.prompt_tokens,
            total: usage.total_tokens,
          },
        }
      : {}),
  };
}

export const saveAgentReply = traced(
  'saveAgentReply',
  async (
    messages: AgentMessagesService,
    credits: CreditsUtilsService,
    pending: PendingAgentReply | undefined,
    dto: AddMessageDto,
    usage?: OpenRouterChatCompletionResponse['usage'],
  ): Promise<number> => {
    const withBalance = (available?: number) => ({
      ...dto,
      metadata: buildPersistedAgentResponseMetadata(
        dto.metadata ?? {},
        available,
        dto.activeRunId,
        usage,
      ),
    });
    if (!pending) {
      const available = await credits.getOrganizationCreditsBalance(
        dto.organizationId,
      );
      await messages.addMessage(withBalance(available));
      return available;
    }
    const write = await messages.prepareReplyWrite(
      withBalance(),
      pending.input.reservationId,
    );
    const { lockRun, input, overflow } = pending;
    const snapshot = await credits.settleReservation(input, {
      lockRun,
      overflow,
      write,
    });
    return snapshot.available;
  },
);
