import chalk from 'chalk';
import { Command } from 'commander';
import ora from 'ora';
import { requireAuth } from '@/api/client';
import { getActiveBrand } from '@/config/store';
import {
  type GenerationEstimateResult,
  parseEstimateType,
  readGenerationEstimate,
} from '@/operations/generation-estimate';
import { formatHeader, formatLabel, print, printJson } from '@/ui/theme';
import { handleError } from '@/utils/errors';
import { parsePositiveInteger } from '@/utils/options';

function printEstimate({ balance, estimate }: GenerationEstimateResult): void {
  print(formatHeader('Credit Estimate\n'));
  if (estimate.credits === null) {
    print(formatLabel('Cost', 'unavailable'));
    if (estimate.unavailableDetail) print(formatLabel('Reason', estimate.unavailableDetail));
    else if (estimate.unavailableReason) print(formatLabel('Reason', estimate.unavailableReason));
  } else if (estimate.billingMode === 'byok') {
    print(formatLabel('Cost', '0 credits (your own provider key pays)'));
  } else {
    print(formatLabel('Cost', `${estimate.credits.toLocaleString()} credits`));
  }
  if (estimate.modelKey) {
    print(formatLabel('Model', `${estimate.modelKey}${estimate.isAutoPick ? ' (auto pick)' : ''}`));
  }
  print(
    formatLabel('Balance', balance === null ? 'unreadable' : `${balance.toLocaleString()} credits`)
  );
  print();
  print(chalk.dim('An estimate only: nothing was charged or reserved.'));
}

export const estimateCommand = new Command('estimate')
  .description('Show what a generation will cost, and your balance, before starting it')
  .argument('<type>', 'image, image-edit, video, music or voice', parseEstimateType)
  .option('-m, --model <key>', 'Model key; omit to price the model Genfeed would pick')
  .option('-p, --prompt <text>', 'Prompt: lets Genfeed pick the model for image and video')
  .option('-t, --text <text>', 'Voice: the text to speak (priced per character)')
  .option('--voice <id>', 'Voice: the voice to speak with')
  .option('--aspect-ratio <ratio>', 'Aspect ratio, for example 16:9')
  .option('--resolution <resolution>', 'Resolution or quality tier')
  .option('--duration <seconds>', 'Duration in seconds', parsePositiveInteger)
  .option('--outputs <count>', 'Number of outputs', parsePositiveInteger)
  .option('--audio', 'Video: price the clip with audio on')
  .option('-b, --brand <id>', 'Brand ID (overrides active brand)')
  .option('--json', 'Output as JSON')
  .action(async (type, options) => {
    try {
      await requireAuth();
      const brandId = options.brand ?? (await getActiveBrand());
      const spinner = options.json ? undefined : ora('Estimating cost...').start();
      const result = await readGenerationEstimate({
        aspectRatio: options.aspectRatio,
        brandId,
        duration: options.duration,
        isAudioEnabled: options.audio ? true : undefined,
        modelKey: options.model,
        outputs: options.outputs,
        prompt: options.prompt,
        resolution: options.resolution,
        text: options.text,
        type,
        voiceId: options.voice,
      });
      spinner?.stop();

      if (options.json) {
        printJson(result);
        return;
      }
      printEstimate(result);
    } catch (error) {
      handleError(error);
    }
  });
