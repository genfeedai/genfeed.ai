import type { CreditsUtilsService } from '@api/collections/credits/services/credits.utils.service';
import { HOOK_REMIX_CREDITS_PER_VIDEO } from '@api/endpoints/v1/hook-remix/hook-remix-credits.guard';
import type { CreditsGuardRequest } from '@api/helpers/guards/credits/credits.guard';
import { traced } from '@libs/tracing/traced';

/**
 * Narrows the credits held for a batch to the jobs that queued. The credits
 * interceptor settles whatever `creditsConfig` says once the handler returns,
 * and a hold is settled at its full amount or not at all, so a partial batch
 * gives the hold back and charges the queued jobs on their own.
 */
export const settleHookRemixCredits = traced(
  'settleHookRemixCredits',
  async (params: {
    creditsUtilsService: Pick<CreditsUtilsService, 'releaseReservation'>;
    organizationId: string;
    queued: number;
    request: Pick<CreditsGuardRequest, 'creditsConfig'>;
  }): Promise<void> => {
    const config = params.request.creditsConfig;
    if (!config) {
      return;
    }

    const owed = params.queued * HOOK_REMIX_CREDITS_PER_VIDEO;
    if (owed >= (config.amount ?? 0)) {
      return;
    }

    if (owed > 0 && config.reservationId) {
      await params.creditsUtilsService.releaseReservation({
        organizationId: params.organizationId,
        reservationId: config.reservationId,
      });
      delete config.reservationId;
    }
    // A zero amount makes the interceptor release any hold that is still open.
    config.amount = owed;
  },
);
