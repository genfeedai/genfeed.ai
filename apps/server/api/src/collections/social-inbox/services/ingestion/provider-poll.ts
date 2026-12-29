import {
  extractProviderErrorMessage,
  isProviderRateLimit,
} from '@api/collections/social-inbox/services/ingestion/provider-poll-errors.util';
import { SocialInboxProviderError } from '@api/collections/social-inbox/services/social-inbox.types';
import {
  isTwitterCreditsDepletedError,
  X_CREDITS_DEPLETED_ERROR,
} from '@api/services/integrations/twitter/utils/twitter-api-error.util';
import { Platform } from '@genfeedai/contracts';
import type { LoggerService } from '@libs/logger/logger.service';
import { traced } from '@libs/tracing/traced';

/** Reads from a platform; a failure says whether waiting would help. */
export const pollInboxProvider = traced(
  'pollInboxProvider',
  async <T>(
    list: () => Promise<T>,
    {
      cursor,
      logger,
      platform,
    }: {
      cursor: string | undefined;
      logger: Pick<LoggerService, 'warn'> | undefined;
      platform: string;
    },
  ): Promise<T> => {
    try {
      return await list();
    } catch (error: unknown) {
      const isRateLimited = isProviderRateLimit(error);
      logger?.warn('Social inbox provider poll failed', {
        cursor,
        isRateLimited,
        platform,
      });
      const message =
        platform === Platform.TWITTER && isTwitterCreditsDepletedError(error)
          ? X_CREDITS_DEPLETED_ERROR
          : extractProviderErrorMessage(error);
      throw new SocialInboxProviderError(message, {
        cause: error,
        cursor,
        isRateLimited,
        platform,
      });
    }
  },
);
