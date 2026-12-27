import type {
  TextTask,
  TextTaskModelScope,
  TextTaskModelService,
} from '@api/services/text-task-model/text-task-model.service';
import { LLM_DEFAULTS } from '@genfeedai/contracts/constants';
import { vi } from 'vitest';

type SavedTextModels = Partial<Record<TextTask, string>>;

/**
 * A resolver with these saved models; unsaved tasks use the system default.
 * `personal` holds the caller's own defaults, which need a user to apply.
 */
export function testTextTaskModel(
  saved: SavedTextModels = {},
  personal: SavedTextModels = {},
) {
  const models: Record<TextTask, string> = {
    copywriting: LLM_DEFAULTS.contentWriting,
    rewriting: LLM_DEFAULTS.productTextFallback,
    ...saved,
  };
  const personalDefault = vi.fn(
    async (
      task: TextTask,
      { userId }: TextTaskModelScope,
    ): Promise<string | undefined> => (userId ? personal[task] : undefined),
  );
  const resolve = vi.fn(
    async (task: TextTask, scope: TextTaskModelScope): Promise<string> =>
      scope.explicit ||
      (scope.userId ? personal[task] : undefined) ||
      models[task],
  );
  const writingModelKey = vi.fn(
    async (key: string | null | undefined): Promise<string | undefined> =>
      key ?? undefined,
  );
  return {
    personalDefault,
    resolve,
    writingModelKey,
  } as unknown as TextTaskModelService & {
    personalDefault: typeof personalDefault;
    resolve: typeof resolve;
  };
}
