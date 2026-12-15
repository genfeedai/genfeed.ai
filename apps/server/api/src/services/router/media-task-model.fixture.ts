import type {
  MediaTask,
  MediaTaskModelScope,
  MediaTaskModelService,
} from '@api/services/router/media-task-model.service';
import { vi } from 'vitest';

/** A resolver with these saved models; every other task has none. */
export function testMediaTaskModel(
  saved: Partial<Record<MediaTask, string>> = {},
) {
  const savedDefault = vi.fn(
    async (
      task: MediaTask,
      _scope: MediaTaskModelScope,
    ): Promise<string | undefined> => saved[task],
  );
  return { savedDefault } as unknown as MediaTaskModelService & {
    savedDefault: typeof savedDefault;
  };
}
