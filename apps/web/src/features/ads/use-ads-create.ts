import {
  AdsPlatform,
  type MetaLibraryDraftInput,
} from '@genfeedai/contracts/interfaces';
import { useAuthedQuery } from '@hooks/auth/use-authed-query/use-authed-query';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import { AdsGatewayService } from '@services/ads/ads-gateway.service';
import type { AdsAccountScope } from '@services/ads/ads-gateway.types';
import { getJsonApiErrorMessage } from '@services/core/json-api-error-message';
import { logger } from '@services/core/logger.service';
import { useQueryClient } from '@tanstack/react-query';
import { getErrorStatus } from '@utils/error/json-api-status.util';
import { useState } from 'react';
import type {
  AdsCreateOutcome,
  ReviewedAdDraft,
} from '@/features/ads/props/ads-create.props';

const service = (token: string) => AdsGatewayService.getInstance(token);

/** The API answers these before it asks Meta to create anything. */
const REFUSED_STATUSES: ReadonlySet<number | undefined> = new Set([
  400, 401, 403, 404, 422, 429,
]);

export function useAdDraftDefaults(scope: AdsAccountScope | undefined) {
  const account = scope ?? {
    adAccountId: '',
    credentialId: '',
    platform: AdsPlatform.META,
  };
  return useAuthedQuery({
    enabled: Boolean(scope),
    queryFn: (ads: AdsGatewayService, signal) =>
      ads.getMetaDraftDefaults(account, signal),
    queryKey: [
      'ads-manager',
      account.platform,
      account.credentialId,
      account.adAccountId,
      'draft-defaults',
    ],
    service,
  });
}

/**
 * Creates one reviewed ad. A retry repeats the same request under the same id,
 * which resumes it: what Meta already has is never created twice.
 */
export function useAdsCreate(scope: AdsAccountScope) {
  const getService = useAuthedService(service);
  const queryClient = useQueryClient();
  const [request, setRequest] = useState<MetaLibraryDraftInput>();
  const [outcome, setOutcome] = useState<AdsCreateOutcome>();
  const [isCreating, setIsCreating] = useState(false);

  async function send(
    input: MetaLibraryDraftInput,
    isRetry: boolean,
  ): Promise<AdsCreateOutcome> {
    try {
      const ads = await getService();
      return { result: await ads.createMetaDraft(input), status: 'answered' };
    } catch (error) {
      logger.error('Failed to create a Meta ad', error);
      // A refused retry says nothing about what the first attempt created.
      return !isRetry && REFUSED_STATUSES.has(getErrorStatus(error))
        ? { message: getJsonApiErrorMessage(error, ''), status: 'refused' }
        : { status: 'unknown' };
    } finally {
      void queryClient.invalidateQueries({
        queryKey: [
          'ads-manager',
          scope.platform,
          scope.credentialId,
          scope.adAccountId,
        ],
      });
    }
  }

  async function run(
    input: MetaLibraryDraftInput,
    isRetry: boolean,
  ): Promise<void> {
    setIsCreating(true);
    setRequest(input);
    setOutcome(await send(input, isRetry));
    setIsCreating(false);
  }

  return {
    create: (draft: ReviewedAdDraft) =>
      run({ ...draft, requestId: crypto.randomUUID() }, false),
    isCreating,
    outcome,
    retry: () => (request ? run(request, true) : Promise.resolve()),
  };
}
