'use client';

import type {
  AdMultiplierQuote,
  AdMultiplierSelection,
} from '@genfeedai/contracts/api-types/contracts/ad-multiplier-run.contract';
import { AdMultiplierRunsService } from '@genfeedai/services/content/ad-multiplier-runs.service';
import { getJsonApiErrorMessage } from '@genfeedai/services/core/json-api-error-message';
import { useAuthedQuery } from '@hooks/auth/use-authed-query/use-authed-query';
import { useTranslations } from 'next-intl';
import { useDebounce } from '@/hooks/utils/use-debounce/use-debounce';

const QUOTE_DELAY_MS = 400;

/** The price of exactly this selection, or nothing while it is being read. */
export function useAdMultiplierQuote(
  brandId: string,
  selection: AdMultiplierSelection,
  isEnabled: boolean,
): {
  error: string | null;
  isLoading: boolean;
  quote?: AdMultiplierQuote;
  refresh: () => Promise<unknown>;
} {
  const translate = useTranslations('pages.adMultiplier');
  const selectionKey = JSON.stringify(selection);
  const settledKey = useDebounce(selectionKey, QUOTE_DELAY_MS);
  const isSettled = settledKey === selectionKey;
  const query = useAuthedQuery({
    enabled: isEnabled && isSettled,
    queryFn: (service, signal) => service.quote(brandId, selection, signal),
    queryKey: ['ad-multiplier-quote', brandId, selectionKey],
    retry: false,
    service: (token: string) => AdMultiplierRunsService.getInstance(token),
    // A price is only shown as current when it was just read.
    staleTime: 0,
  });
  return {
    error:
      isEnabled && isSettled && query.isError
        ? getJsonApiErrorMessage(query.error, translate('priceFailed'))
        : null,
    isLoading: isEnabled && (!isSettled || query.isFetching),
    quote: isEnabled && isSettled && !query.isError ? query.data : undefined,
    refresh: query.refetch,
  };
}
