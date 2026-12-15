import type {
  TextTask,
  TextTaskModelScope,
  TextTaskModelService,
} from '@api/services/text-task-model/text-task-model.service';
import { LLM_DEFAULTS } from '@genfeedai/contracts/constants';
import { vi } from 'vitest';

/** A resolver with these saved models; unsaved tasks use the system default. */
export function testTextTaskModel(
  saved: Partial<Record<TextTask, string>> = {},
) {
  const models: Record<TextTask, string> = {
    copywriting: LLM_DEFAULTS.contentWriting,
    rewriting: LLM_DEFAULTS.productTextFallback,
    ...saved,
  };
  const resolve = vi.fn(
    async (task: TextTask, scope: TextTaskModelScope): Promise<string> =>
      scope.explicit || models[task],
  );
  return { resolve } as unknown as TextTaskModelService & {
    resolve: typeof resolve;
  };
}
