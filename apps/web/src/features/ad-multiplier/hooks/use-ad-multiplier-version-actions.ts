'use client';

import type {
  AdMultiplierRun,
  AdMultiplierVersion,
} from '@genfeedai/contracts/api-types/contracts/ad-multiplier-run.contract';
import { AdMultiplierRunsService } from '@genfeedai/services/content/ad-multiplier-runs.service';
import {
  getJsonApiErrorMember,
  getJsonApiErrorMessage,
} from '@genfeedai/services/core/json-api-error-message';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useState } from 'react';

const CONFLICT_STATUS = 409;

/** Keeps a version or makes it again, at a price the person has seen. */
export function useAdMultiplierVersionActions(
  brandId: string,
  run: AdMultiplierRun,
  version: AdMultiplierVersion,
): {
  busyAction: 'keep' | 'retry' | null;
  error: string | null;
  keep: () => Promise<void>;
  retry: () => Promise<void>;
  retryCredits: number;
} {
  const translate = useTranslations('pages.adMultiplier');
  const queryClient = useQueryClient();
  const getRunsService = useAuthedService((token: string) =>
    AdMultiplierRunsService.getInstance(token),
  );
  const [busyAction, setBusyAction] = useState<'keep' | 'retry' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [retryCredits, setRetryCredits] = useState(version.credits);

  const refresh = () =>
    queryClient.invalidateQueries({
      queryKey: ['ad-multiplier-runs', brandId, run.selection.sourceVideoId],
    });

  const act = async (
    action: 'keep' | 'retry',
    perform: (service: AdMultiplierRunsService) => Promise<unknown>,
  ) => {
    if (busyAction) return;
    setBusyAction(action);
    setError(null);
    try {
      const service = await getRunsService();
      try {
        await perform(service);
        await refresh();
      } catch (failure) {
        setError(getJsonApiErrorMessage(failure, translate('actionFailed')));
        if (
          action === 'retry' &&
          getJsonApiErrorMember(failure)?.status === CONFLICT_STATUS
        )
          await readNewPrice(service);
      }
    } catch (failure) {
      setError(getJsonApiErrorMessage(failure, translate('actionFailed')));
    } finally {
      setBusyAction(null);
    }
  };

  // The button must show the new price before the next press accepts it.
  const readNewPrice = async (service: AdMultiplierRunsService) => {
    const quote = await service.quote(brandId, {
      ...run.selection,
      ...(run.model ? { modelKey: run.model.modelKey } : {}),
    });
    const price = quote.versions.find(
      ({ kind, language, lookId }) =>
        kind === version.kind &&
        language === version.language &&
        lookId === version.lookId,
    );
    if (price) setRetryCredits(price.credits);
    await refresh();
  };

  return {
    busyAction,
    error,
    keep: () =>
      act('keep', (service) =>
        service.keep(brandId, run.id, version.id, !version.isKept),
      ),
    retry: () =>
      act('retry', (service) =>
        service.retry(brandId, run.id, version.id, retryCredits),
      ),
    retryCredits,
  };
}
