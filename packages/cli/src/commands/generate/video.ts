import { Command } from 'commander';
import ora from 'ora';
import { requireAuth } from '@/api/client';
import { createVideo, getVideo, type Video } from '@/api/videos';
import { getActiveProfile } from '@/config/store';
import { handleError } from '@/utils/errors';
import { parsePositiveInteger } from '@/utils/options';
import {
  downloadGeneratedFile,
  printGeneratedResult,
  printGenerationStarted,
  requireGenerationBrand,
  waitForGenerated,
} from './helpers';

export const videoCommand = new Command('video')
  .description('Generate an AI video')
  .argument('<prompt>', 'The prompt describing the video to generate')
  .option('-m, --model <model>', 'Model to use for generation')
  .option('-d, --duration <seconds>', 'Video duration in seconds', parsePositiveInteger)
  .option(
    '-r, --resolution <res>',
    'Video resolution the model supports, for example 768P, 1080p or 2K'
  )
  .option('-b, --brand <id>', 'Brand ID (overrides active brand)')
  .option(
    '--context <text>',
    'Transient task context prepended to this prompt only. It is not saved as Knowledge.'
  )
  .option('-o, --output <path>', 'Download video to file')
  .option('--no-wait', 'Do not wait for generation to complete')
  .option('--json', 'Output as JSON')
  .action(async (prompt, options) => {
    try {
      await requireAuth();

      const brandId = await requireGenerationBrand(options.brand);
      const { profile } = await getActiveProfile();
      const model = options.model ?? profile.defaults.videoModel;

      const spinner = ora('Creating video...').start();

      const video = await createVideo({
        brandId,
        duration: options.duration,
        model,
        resolution: options.resolution,
        text: options.context ? `Task context:\n${options.context}\n\n${prompt}` : prompt,
      });

      if (!options.wait) {
        spinner.succeed('Video generation started');
        printGenerationStarted(video.id, video.status, options.json);
        return;
      }

      const { result, elapsed } = await waitForGenerated<Video>(
        spinner,
        'video',
        'Video',
        (signal) => getVideo(video.id, signal),
        video.id,
        'VIDEO',
        600000
      );

      printGeneratedResult(
        options.json,
        {
          duration: result.duration,
          elapsed,
          id: result.id,
          model: result.model,
          resolution: result.resolution,
          status: result.status,
          url: result.url,
        },
        [
          ['URL', result.url ?? 'N/A'],
          result.duration ? ['Duration', `${result.duration}s`] : false,
          result.resolution ? ['Resolution', result.resolution] : false,
          ['Model', result.model],
        ]
      );

      if (options.output && result.url) {
        await downloadGeneratedFile('video', options.output, result.url);
      }
    } catch (error) {
      handleError(error);
    }
  });
