import { EditorRenderProcessor } from '@files/processors/editor-render.processor';
import { FileProcessor } from '@files/processors/file.processor';
import { ImageProcessor } from '@files/processors/image.processor';
import { resolveProcessors } from '@files/processors/processor-role.util';
import { TaskProcessor } from '@files/processors/task.processor';
import { VideoProcessor } from '@files/processors/video.processor';
import { YoutubeProcessor } from '@files/processors/youtube.processor';
import { describe, expect, it } from 'vitest';
import packageJson from '../../package.json';

const MEDIA_JOBS = [
  FileProcessor,
  ImageProcessor,
  TaskProcessor,
  VideoProcessor,
  YoutubeProcessor,
];

describe('resolveProcessors', () => {
  it.each([
    ['start:prod', [...MEDIA_JOBS, EditorRenderProcessor]],
    ['start:prod:editor-render', [EditorRenderProcessor]],
    ['start:prod:media-jobs', MEDIA_JOBS],
  ] as const)('drains the queues %s is for', (script, processors) => {
    expect(resolveProcessors(packageJson.scripts[script].split(' '))).toEqual(
      processors,
    );
  });

  it('refuses to boot on a role it does not know', () => {
    expect(() => resolveProcessors(['node', 'main', '--role=render'])).toThrow(
      'Unknown files service role "render"; expected editor-render or media-jobs',
    );
  });
});
