import type { ProviderCreditReporter } from '@api/services/integrations/_shared/provider-credit-reporter';
import { traced } from '@libs/tracing/traced';
import { isTwitterCreditsDepletedError } from './twitter-api-error.util';

// The X application pays for both app bearer and delegated OAuth requests.
export const observeXRequest = traced(
  'observeXRequest',
  async <T>(
    alerts: ProviderCreditReporter | undefined,
    request: Promise<T>,
  ): Promise<T> => {
    try {
      const result = await request;
      void alerts?.recovered('twitter');
      return result;
    } catch (error) {
      if (isTwitterCreditsDepletedError(error)) void alerts?.refused('twitter');
      throw error;
    }
  },
);
