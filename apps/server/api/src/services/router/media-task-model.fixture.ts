import type {
  MediaTask,
  MediaTaskModelScope,
  MediaTaskModelService,
} from '@api/services/router/media-task-model.service';
import { vi } from 'vitest';

type SavedMediaModels = Partial<Record<MediaTask, string>>;
type PersonalRequest = { autoSelectModel?: boolean; model?: string };

/**
 * A resolver with these saved models; every other task has none. `personal`
 * holds the caller's own defaults, which need a user to apply; `picked` holds
 * the models picked in a conversation, which need a thread to apply.
 */
export function testMediaTaskModel(
  saved: SavedMediaModels = {},
  personal: SavedMediaModels = {},
  picked: SavedMediaModels = {},
) {
  const savedDefault = vi.fn(
    async (
      task: MediaTask,
      { threadId, userId }: MediaTaskModelScope,
    ): Promise<string | undefined> =>
      (threadId ? picked[task] : undefined) ??
      (userId ? personal[task] : undefined) ??
      saved[task],
  );
  const withPersonal = <T extends PersonalRequest>(
    task: MediaTask,
    { threadId }: { threadId?: string | null },
    request: T,
  ): T => {
    const model = (threadId ? picked[task] : undefined) ?? personal[task];
    return request.model || request.autoSelectModel || !model
      ? request
      : { ...request, model };
  };
  const withPersonalDefault = vi.fn(
    async (
      task: MediaTask,
      scope: { threadId?: string | null },
      request: PersonalRequest,
    ) => withPersonal(task, scope, request),
  );
  const withPersonalEditDefault = vi.fn(
    async (_user: unknown, request: PersonalRequest) =>
      withPersonal('image-edit', {}, request),
  );
  return {
    savedDefault,
    withPersonalDefault,
    withPersonalEditDefault,
  } as unknown as MediaTaskModelService & {
    savedDefault: typeof savedDefault;
  };
}
