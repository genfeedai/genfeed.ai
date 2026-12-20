import type {
  ConversationModelChoiceService,
  ConversationModelScope,
} from '@api/services/router/conversation-model-choice.service';
import type { GenerationChoiceType } from '@genfeedai/contracts/constants';
import { vi } from 'vitest';

/** A conversation with these picks, read only by work that names a thread. */
export function testConversationModelChoice(
  picks: Partial<Record<GenerationChoiceType, string>> = {},
) {
  const find = vi.fn(
    async (
      type: GenerationChoiceType,
      { eligibleModelKeys, threadId }: ConversationModelScope,
    ): Promise<string | undefined> => {
      const key = threadId ? picks[type] : undefined;
      return key && eligibleModelKeys?.includes(key) === false
        ? undefined
        : key;
    },
  );
  return { find } as unknown as ConversationModelChoiceService & {
    find: typeof find;
  };
}
