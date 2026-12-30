import { mapTikTokFailure } from '@api/services/integrations/publishers/provider-publish-error.mappers';
import { toPublishError } from '@api/services/integrations/publishers/publish-error.util';
import type { LoggerService } from '@libs/logger/logger.service';
import type { AxiosError } from 'axios';

/**
 * TikTok's own answer is a warning here: the publish run reports it once, when
 * it ends the post. A failure TikTok never explained is a fault and stays an
 * error.
 */
export function logTikTokStepFailure(
  logger: Pick<LoggerService, 'error' | 'warn'>,
  message: string,
  error: unknown,
): void {
  const details = (error as AxiosError)?.response?.data || error;
  if (toPublishError(error, mapTikTokFailure)) logger.warn(message, details);
  else logger.error(message, details);
}
