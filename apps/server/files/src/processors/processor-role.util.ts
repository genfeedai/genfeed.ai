import { EditorRenderProcessor } from '@files/processors/editor-render.processor';
import { FileProcessor } from '@files/processors/file.processor';
import { ImageProcessor } from '@files/processors/image.processor';
import { TaskProcessor } from '@files/processors/task.processor';
import { VideoProcessor } from '@files/processors/video.processor';
import { YoutubeProcessor } from '@files/processors/youtube.processor';
import type { Type } from '@nestjs/common';

const ROLE_FLAG = '--role=';

const MEDIA_JOB_PROCESSORS: Type[] = [
  FileProcessor,
  ImageProcessor,
  TaskProcessor,
  VideoProcessor,
  YoutubeProcessor,
];

const PROCESSORS_BY_ROLE = new Map<string, Type[]>([
  ['editor-render', [EditorRenderProcessor]],
  ['media-jobs', MEDIA_JOB_PROCESSORS],
]);

/**
 * The queues this process drains. Without a role it drains all of them, which
 * is what a self-hosted or local files service does. The hosted stack can run
 * editor renders as a separate service (`start:prod:editor-render`) next to one
 * that leaves them alone (`start:prod:media-jobs`).
 */
export function resolveProcessors(argv: readonly string[]): Type[] {
  const role = argv
    .find((argument) => argument.startsWith(ROLE_FLAG))
    ?.slice(ROLE_FLAG.length);
  if (role === undefined) {
    return [...MEDIA_JOB_PROCESSORS, EditorRenderProcessor];
  }

  const processors = PROCESSORS_BY_ROLE.get(role);
  if (!processors) {
    throw new Error(
      `Unknown files service role "${role}"; expected ${[...PROCESSORS_BY_ROLE.keys()].join(' or ')}`,
    );
  }
  return processors;
}
