'use client';

import { AgentGenerationQuoteUnavailableReason } from '@genfeedai/contracts/interfaces';
import type { StudioGenerationCostEstimate } from '@genfeedai/contracts/interfaces/studio/studio-playground.interface';
import { useAuthedQuery } from '@hooks/auth/use-authed-query/use-authed-query';
import {
  type GenerateVoiceParams,
  VoicesService,
} from '@services/ingredients/voices.service';
import { STUDIO_ESTIMATE_DEBOUNCE_MS } from '@/features/studio/playground/hooks/useStudioGenerationEstimate';
import { useDebounce } from '@/hooks/utils/use-debounce/use-debounce';

/**
 * What speaking a script costs, read from `POST /voices/generate/quote` for
 * the body the request would submit. Waits for a pause in typing, like the
 * other Studio estimates; `request: null` means there is nothing to speak yet.
 */
export function useStudioSpeechEstimate(
  request: GenerateVoiceParams | null,
): StudioGenerationCostEstimate {
  const body = request ? JSON.stringify(request) : null;
  const settledBody = useDebounce(body, STUDIO_ESTIMATE_DEBOUNCE_MS);
  const isSettled = body === settledBody;
  const { data: quote, isError } = useAuthedQuery({
    enabled: body !== null && isSettled,
    queryFn: (service: VoicesService, signal) => {
      if (!request) throw new Error('There is no narration to price');
      return service.quoteSpeech(request, signal);
    },
    queryKey: ['studio-speech-estimate', body],
    retry: false,
    service: (token: string) => VoicesService.getInstance(token),
    // A price shown before spending is always checked again.
    staleTime: 0,
  });

  if (body === null)
    return {
      credits: null,
      status: 'unavailable',
      unavailableReason:
        AgentGenerationQuoteUnavailableReason.INSUFFICIENT_INPUT,
    };
  if (isSettled && isError)
    return {
      credits: null,
      status: 'unavailable',
      unavailableReason: AgentGenerationQuoteUnavailableReason.ERROR,
    };
  if (!isSettled || !quote) return { credits: null, status: 'loading' };
  return {
    billingMode: quote.billingMode,
    credits: quote.credits,
    status: 'estimated',
  };
}
