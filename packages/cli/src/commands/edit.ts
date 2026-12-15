import { VISUAL_CODE_DEFAULT_SETTINGS } from '@genfeedai/contracts/constants/visual-code.constant';
import { Command } from 'commander';
import { runLocalEdit } from '@/operations/local-edit';
import { printJson } from '@/ui/theme';
import { parsePositiveInteger } from '@/utils/options';

export const editCommand = new Command('edit')
  .description('Edit in the current workspace without uploading files')
  .addCommand(
    new Command('trim')
      .description('Cut an MP4 or MOV locally with FFmpeg')
      .argument('<input>')
      .argument('<output.mp4>')
      .option('--start <seconds>', 'Start time', Number, 0)
      .requiredOption('--duration <seconds>', 'Clip length', Number)
      .action(async (input, output, options) => {
        printJson(
          await runLocalEdit(input, output, {
            durationSeconds: options.duration,
            operation: 'trim',
            startSeconds: options.start,
          })
        );
      })
  )
  .addCommand(
    new Command('render')
      .description(
        'Render a Remotion or Three.js VisualComposition with the isolated local coordinator'
      )
      .argument('<source.tsx>')
      .argument('<output.mp4>')
      .option(
        '--width <pixels>',
        'Output width',
        parsePositiveInteger,
        VISUAL_CODE_DEFAULT_SETTINGS.width
      )
      .option(
        '--height <pixels>',
        'Output height',
        parsePositiveInteger,
        VISUAL_CODE_DEFAULT_SETTINGS.height
      )
      .option(
        '--frames <count>',
        'Frames at 30 fps',
        parsePositiveInteger,
        VISUAL_CODE_DEFAULT_SETTINGS.durationFrames
      )
      .action(async (input, output, options) => {
        printJson(
          await runLocalEdit(input, output, {
            operation: 'motion',
            settings: {
              durationFrames: options.frames,
              fps: 30,
              height: options.height,
              width: options.width,
            },
          })
        );
      })
  );
