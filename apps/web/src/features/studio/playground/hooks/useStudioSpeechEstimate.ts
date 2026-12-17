'use client';

import {
  AgentGenerationQuoteUnavailableReason,
  type SpeechGenerationQuote,
} from '@genfeedai/contracts/interfaces';
import type { StudioGenerationCostEstimate } from '@genfeedai/contracts/interfaces/studio/studio-playground.interface';
import { useAuthIdentity } from '@hooks/auth/use-auth-identity/use-auth-identity';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import { EnvironmentService } from '@services/core/environment.service';
import { logger } from '@services/core/logger.service';
import {
  type GenerateVoiceParams,
  VoicesService,
} from '@services/ingredients/voices.service';
import { useEffect, useRef, useState } from 'react';
import { STUDIO_ESTIMATE_DEBOUNCE_MS } from '@/features/studio/playground/hooks/useStudioGenerationEstimate';

interface SpeechEstimateRecord {
  fingerprint: string;
  ownerEpoch: number;
  quote: SpeechGenerationQuote | null;
}

/**
 * What speaking a script costs, read from `POST /voices/generate/quote` for
 * the body the request would submit. Debounced and abortable like the other
 * Studio estimates; `request: null` means there is nothing to speak yet.
 */
export function useStudioSpeechEstimate(
  request: GenerateVoiceParams | null,
): StudioGenerationCostEstimate {
  const getVoicesService = useAuthedService((token: string) =>
    VoicesService.getInstance(token),
  );
  const { orgId, userId, sessionId } = useAuthIdentity();
  const [record, setRecord] = useState<SpeechEstimateRecord | null>(null);
  // The quote is org-funded (BYOK or platform), so the scope is part of it.
  const fingerprint = request
    ? JSON.stringify([
        userId ?? null,
        orgId ?? null,
        sessionId ?? null,
        EnvironmentService.apiEndpoint,
        request,
      ])
    : null;
  const ownerRef = useRef({ fingerprint, epoch: 0 });
  if (ownerRef.current.fingerprint !== fingerprint)
    ownerRef.current = { fingerprint, epoch: ownerRef.current.epoch + 1 };
  const owner = ownerRef.current;

  // use-effect-audit: ignore abortable request
  useEffect(() => {
    if (!fingerprint) return;
    const [, , , , body]: [
      unknown,
      unknown,
      unknown,
      unknown,
      GenerateVoiceParams,
    ] = JSON.parse(fingerprint);
    const controller = new AbortController();
    const canApply = () =>
      !controller.signal.aborted && ownerRef.current === owner;
    const timer = setTimeout(() => {
      void (async () => {
        try {
          if (!canApply()) return;
          const service = await getVoicesService();
          if (!canApply()) return;
          const quote = await service.quoteSpeech(body, controller.signal);
          if (canApply())
            setRecord({ fingerprint, ownerEpoch: owner.epoch, quote });
        } catch (error: unknown) {
          if (!canApply()) return;
          logger.error('Studio speech estimate failed', error);
          setRecord({ fingerprint, ownerEpoch: owner.epoch, quote: null });
        }
      })();
    }, STUDIO_ESTIMATE_DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [fingerprint, getVoicesService, owner]);

  if (!fingerprint)
    return {
      credits: null,
      status: 'unavailable',
      unavailableReason:
        AgentGenerationQuoteUnavailableReason.INSUFFICIENT_INPUT,
    };
  if (record?.fingerprint !== fingerprint || record.ownerEpoch !== owner.epoch)
    return { credits: null, status: 'loading' };
  if (!record.quote)
    return {
      credits: null,
      status: 'unavailable',
      unavailableReason: AgentGenerationQuoteUnavailableReason.ERROR,
    };
  const { billingMode, credits } = record.quote;
  return { billingMode, credits, status: 'estimated' };
}
