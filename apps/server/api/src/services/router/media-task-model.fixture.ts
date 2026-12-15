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
 * holds the caller's own defaults, which need a user to apply.
 */
export function testMediaTaskModel(
  saved: SavedMediaModels = {},
  personal: SavedMediaModels = {},
) {
  const savedDefault = vi.fn(
    async (
      task: MediaTask,
      { userId }: MediaTaskModelScope,
    ): Promise<string | undefined> =>
      (userId ? personal[task] : undefined) ?? saved[task],
  );
  const withPersonal = <T extends PersonalRequest>(
    task: MediaTask,
    request: T,
  ): T =>
    request.model || request.autoSelectModel || !personal[task]
      ? request
      : { ...request, model: personal[task] };
  const withPersonalDefault = vi.fn(
    async (task: MediaTask, _user: unknown, request: PersonalRequest) =>
      withPersonal(task, request),
  );
  const withPersonalEditDefault = vi.fn(
    async (_user: unknown, request: PersonalRequest) =>
      withPersonal('image-edit', request),
  );
  return {
    savedDefault,
    withPersonalDefault,
    withPersonalEditDefault,
  } as unknown as MediaTaskModelService & {
    savedDefault: typeof savedDefault;
  };
}
