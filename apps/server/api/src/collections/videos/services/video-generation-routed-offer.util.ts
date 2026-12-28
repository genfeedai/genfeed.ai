import { assertProviderOfferAvailable } from '@api/collections/models/utils/assert-provider-offer-available.util';
import {
  KLING_45_FAL_IMAGE,
  KLING_45_FAL_TEXT,
  mapProviderOfferInput,
} from '@api/collections/models/utils/provider-offer-input.util';
import type {
  DispatchVideoGenerationParams,
  PreparedFalVideoDispatch,
} from '@api/collections/videos/services/video-generation.types';
import type { ModelCreditQuoteInput } from '@api/helpers/utils/credits/model-credit-quote.util';
import { FalOutOfCreditError } from '@api/services/integrations/fal/errors/fal-out-of-credit.error';
import { HeyGenSubmissionRejectedError } from '@api/services/integrations/heygen/errors/heygen-submission-rejected.error';
import { isReplicateQuotaError } from '@api/services/integrations/replicate/errors/replicate-provider.error';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { HEYGEN_VIDEO_OFFER, MODEL_KEYS } from '@genfeedai/contracts/constants';
import type {
  ModelBillableQuoteSnapshot,
  RoutedModelDispatch,
} from '@genfeedai/contracts/interfaces';
import { isRecord } from '@genfeedai/utils/data/extract.util';
import type { LoggerService } from '@libs/logger/logger.service';
import { traced } from '@libs/tracing/traced';
import { HttpException, HttpStatus } from '@nestjs/common';
import { isAxiosError } from 'axios';

export type RoutedVideoTarget =
  | RoutedModelDispatch
  | NonNullable<RoutedModelDispatch['fallback']>;

/** The part of a dispatch the chosen offer decides. */
export type RoutedVideoDispatchParams = Pick<
  DispatchVideoGenerationParams,
  | 'isRoutedOffer'
  | 'model'
  | 'modelEndpoint'
  | 'modelInputSchema'
  | 'modelProvider'
  | 'modelSchemaFamily'
  | 'preparedFalDispatch'
  | 'promptParams'
>;

/** A quote prices one reviewed contract; a changed contract needs a fresh quote. */
function assertRoutedOfferCurrent(
  registration: {
    endpoint?: string | null;
    reviewedProviderContractVersion?: string | null;
  },
  target: { endpoint: string },
  quoteRateVersion: string | null | undefined,
): void {
  const version =
    'rateVersion' in target
      ? (target as { rateVersion?: string }).rateVersion
      : quoteRateVersion;
  if (
    registration.reviewedProviderContractVersion !== version ||
    registration.endpoint !== target.endpoint
  )
    throw new HttpException(
      'Provider contract changed. Request a fresh quote.',
      HttpStatus.CONFLICT,
    );
}

/**
 * The input one offer receives for a job prepared for `model`. An offer that
 * was withdrawn, repriced or cannot take the input equally is refused.
 */
export const prepareRoutedVideoInput = traced(
  'prepareRoutedVideoInput',
  async (args: {
    model: string;
    organizationId: string;
    prisma: PrismaService;
    quoteRateVersion: string | null | undefined;
    request: ModelCreditQuoteInput & { providerInput: Record<string, unknown> };
    target: RoutedVideoTarget;
  }): Promise<{
    input: Record<string, unknown>;
    inputSchema?: Record<string, unknown>;
  }> => {
    const { target } = args;
    const registration = await assertProviderOfferAvailable(
      args.prisma,
      target.offerId,
      target.provider,
      args.organizationId,
    );
    assertRoutedOfferCurrent(registration, target, args.quoteRateVersion);
    const input =
      target.executionModelKey === args.model
        ? args.request.providerInput
        : mapProviderOfferInput(
            registration.providerInputSchema,
            args.request,
            {
              endpoint: target.endpoint,
              provider: target.provider,
            },
          );
    if (!input)
      throw new HttpException(
        'Provider input is incompatible with this quote.',
        HttpStatus.CONFLICT,
      );
    return {
      input,
      inputSchema: isRecord(registration.providerInputSchema)
        ? registration.providerInputSchema
        : undefined,
    };
  },
);

/**
 * Sends one video to the offer its quote selected. The next reviewed offer is
 * tried only after a confirmed refusal: a timeout, a missing job id or a
 * failure after acceptance is never evidence that another POST would be safe.
 * A customer's own key never falls back to the platform account.
 */
export const dispatchRoutedVideo = traced(
  'dispatchRoutedVideo',
  async <T>(args: {
    abortSignal?: AbortSignal;
    hasOwnKey: boolean;
    ingredientId: string;
    logger: Pick<LoggerService, 'warn'>;
    model: string;
    nativeInput: Record<string, unknown>;
    organizationId: string;
    preparedFalDispatch?: PreparedFalVideoDispatch;
    prisma: PrismaService;
    quote: ModelBillableQuoteSnapshot;
    routed: RoutedModelDispatch;
    submit: (
      params: RoutedVideoDispatchParams,
      target: RoutedVideoTarget,
    ) => Promise<T>;
  }): Promise<T> => {
    const { model, preparedFalDispatch, quote, routed } = args;
    let target: RoutedVideoTarget = routed;
    let next = args.hasOwnKey ? undefined : routed.fallback;
    while (true) {
      const { input, inputSchema } = await prepareRoutedVideoInput({
        model,
        organizationId: args.organizationId,
        prisma: args.prisma,
        quoteRateVersion: quote.rateVersion,
        request: { ...quote.quantities, providerInput: args.nativeInput },
        target,
      });
      const endpoint = resolveRoutedEndpoint(
        model,
        target,
        input,
        preparedFalDispatch,
      );
      try {
        return await args.submit(
          {
            isRoutedOffer: true,
            model: target.executionModelKey,
            modelEndpoint: endpoint,
            modelInputSchema: inputSchema,
            modelProvider: target.provider,
            modelSchemaFamily: target.schemaFamily ?? undefined,
            preparedFalDispatch:
              target.provider === 'fal' ? { endpoint, input } : undefined,
            promptParams: input,
          },
          target,
        );
      } catch (error: unknown) {
        if (
          !next ||
          args.abortSignal?.aborted ||
          !isOfferRefusal(target.provider, error)
        )
          throw error;
        args.logger.warn(
          'Retrying generation on the next reviewed provider offer',
          {
            failedProvider: target.provider,
            ingredientId: args.ingredientId,
            nextProvider: next.provider,
          },
        );
        target = next;
        next = undefined;
      }
    }
  },
);

/**
 * The reviewed fal registration covers both tasks. Use the same frame-specific
 * endpoint as the native preparation, also on failover.
 */
function resolveRoutedEndpoint(
  model: string,
  target: RoutedVideoTarget,
  input: Record<string, unknown>,
  preparedFalDispatch: PreparedFalVideoDispatch | undefined,
): string {
  if (
    target.provider === 'fal' &&
    (model === HEYGEN_VIDEO_OFFER.modelKey ||
      model === MODEL_KEYS.FAL_GOOGLE_GEMINI_OMNI_FLASH ||
      model === MODEL_KEYS.FAL_BYTEDANCE_SEEDANCE_2_6) &&
    target.executionModelKey === model &&
    preparedFalDispatch
  )
    return preparedFalDispatch.endpoint;
  return target.endpoint === KLING_45_FAL_TEXT &&
    (input.start_image_url || input.end_image_url)
    ? KLING_45_FAL_IMAGE
    : target.endpoint;
}

function isOfferRefusal(provider: string, error: unknown): boolean {
  if (provider === 'replicate')
    return (
      isReplicateQuotaError(error) &&
      (error.statusCode === 402 || error.statusCode === 429)
    );
  if (provider === 'heygen')
    return error instanceof HeyGenSubmissionRejectedError;
  return (
    provider === 'fal' &&
    ((error instanceof FalOutOfCreditError && !!error.providerBalance) ||
      (isAxiosError(error) && error.response?.status === 429))
  );
}
