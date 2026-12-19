import type { GenerationBillingService } from '@api/collections/credits/services/generation-billing.service';
import type { FalGenerationCompletionInput } from '@api/collections/credits/services/generation-quote-group.service';
import type { StoredMediaFinalizationObserver } from '@api/endpoints/webhooks/webhooks.service';
import type { LoggerService } from '@libs/logger/logger.service';

/**
 * Most fal video endpoints return only a URL, so the billed quantities come
 * from the stored file. An accepted result stays available when its proof
 * cannot be saved; the missing proof keeps the hold funded.
 */
export function falCompletionObserver(
  billing: Pick<GenerationBillingService, 'recordProviderCompletion'>,
  logger: Pick<LoggerService, 'error'>,
  output: Omit<FalGenerationCompletionInput, 'provider' | 'quantities'>,
): StoredMediaFinalizationObserver {
  return {
    beforeFinalize: async ({ width, height, duration }) => {
      try {
        await billing.recordProviderCompletion({
          ...output,
          provider: 'fal',
          quantities: { duration, height, width },
        });
      } catch (error: unknown) {
        logger.error(
          'Native completion proof persistence failed; retain funding',
          error,
          { ingredientId: output.ingredientId },
        );
      }
    },
  };
}
