import type {
  ImageGenerationContext,
  ImageGenerationSaveDocumentsResult,
  PreparedImageGenerationProvider,
} from '@api/collections/images/services/image-generation.types';
import { isGenerationCancelledError } from '@api/collections/ingredients/errors/generation-cancelled.error';
import { MetadataEntity } from '@api/collections/metadata/entities/metadata.entity';
import type { MetadataService } from '@api/collections/metadata/services/metadata.service';
import { assertProviderOfferAvailable } from '@api/collections/models/utils/assert-provider-offer-available.util';
import { mapProviderOfferInput } from '@api/collections/models/utils/provider-offer-input.util';
import type { DeferredCreditsRequest } from '@api/helpers/utils/credits/generation-credit-cost.util';
import { FalOutOfCreditError } from '@api/services/integrations/fal/errors/fal-out-of-credit.error';
import { ReplicateSubmissionRefusedError } from '@api/services/integrations/replicate/errors/replicate-provider.error';
import { isRecord } from '@genfeedai/utils/data/extract.util';
import type { LoggerService } from '@libs/logger/logger.service';
import { getErrorMessage } from '@libs/utils/error/get-error-message.util';
import { ConflictException } from '@nestjs/common';

type ModelQuote = NonNullable<
  NonNullable<DeferredCreditsRequest['creditsConfig']>['modelQuote']
>;
type RoutedDispatch = NonNullable<ModelQuote['routedDispatch']>;

export interface RoutedDispatchDependencies {
  loggerService: Pick<LoggerService, 'warn'>;
  metadataService: MetadataService;
  getActiveDocument: (
    context: ImageGenerationContext,
  ) =>
    | Pick<
        ImageGenerationSaveDocumentsResult,
        'ingredientData' | 'metadataData'
      >
    | undefined;
  prepareProvider: (
    context: ImageGenerationContext,
  ) => Promise<PreparedImageGenerationProvider | null>;
}

/** Pins the quoted provider offer onto the dispatch context. */
export async function applyRoutedDispatch(
  metadataService: MetadataService,
  context: ImageGenerationContext,
  quote: ModelQuote,
  routed: RoutedDispatch,
): Promise<void> {
  const registration = await assertProviderOfferAvailable(
    metadataService.prisma,
    routed.offerId,
    routed.provider,
    context.user.organizationId,
  );
  if (
    registration.reviewedProviderContractVersion !== quote.rateVersion ||
    registration.endpoint !== routed.endpoint
  )
    throw new ConflictException(
      'Provider contract changed. Request a fresh quote.',
    );
  context.routedDispatch = routed;
  context.modelEndpoint = routed.endpoint;
  context.modelProvider = routed.provider;
  context.modelInputSchema = isRecord(registration.providerInputSchema)
    ? registration.providerInputSchema
    : undefined;
  context.modelSchemaFamily = routed.schemaFamily ?? undefined;
  if (routed.executionModelKey !== context.model) {
    const input = mapProviderOfferInput(
      registration.providerInputSchema,
      {
        ...quote.quantities,
        providerInput: context.compiledDispatch ?? context.providerInput,
      },
      { endpoint: registration.endpoint },
    );
    if (!input)
      throw new ConflictException(
        'Provider input is incompatible with this quote.',
      );
    context.routedInput = input;
  }
}

/** Use the quoted fallback only after a provider refused the submission. */
export function installRoutedFallback(
  dependencies: RoutedDispatchDependencies,
  context: ImageGenerationContext,
  provider: PreparedImageGenerationProvider,
  quote: ModelQuote,
  routed: RoutedDispatch,
  fallback: NonNullable<RoutedDispatch['fallback']>,
): void {
  const { metadataService } = dependencies;
  const initialGenerate = provider.generate.bind(provider);
  const originalInput = context.compiledDispatch ?? context.providerInput;
  provider.generate = async () => {
    context.modelProvider = routed.provider;
    context.routedDispatch = routed;
    const initialTarget = dependencies.getActiveDocument(context) ?? context;
    await metadataService.patch(
      initialTarget.metadataData.id,
      new MetadataEntity({ externalProvider: routed.provider }),
    );
    try {
      return await initialGenerate();
    } catch (error: unknown) {
      if (
        context.abortSignal?.aborted ||
        isGenerationCancelledError(error) ||
        !isSubmissionRefusal(routed.provider, error)
      )
        throw error;
      const registration = await readQuotedFallback(
        dependencies,
        context,
        fallback,
      );
      if (!registration) throw error;
      const input =
        fallback.executionModelKey === context.model
          ? originalInput
          : mapProviderOfferInput(
              registration.providerInputSchema,
              { ...quote.quantities, providerInput: originalInput },
              { endpoint: registration.endpoint },
            );
      if (!input) throw error;
      context.routedDispatch = fallback;
      context.routedInput = input;
      context.modelProvider = fallback.provider;
      context.modelEndpoint = fallback.endpoint;
      context.modelInputSchema = isRecord(registration.providerInputSchema)
        ? registration.providerInputSchema
        : undefined;
      context.modelSchemaFamily = fallback.schemaFamily ?? undefined;
      const target = dependencies.getActiveDocument(context) ?? context;
      await metadataService.patch(
        target.metadataData.id,
        new MetadataEntity({ externalProvider: fallback.provider }),
      );
      const alternate = await dependencies.prepareProvider(context);
      if (!alternate || alternate.completionKind === 'none') throw error;
      return alternate.generate();
    }
  };
}

/**
 * The fallback as it was quoted, or null when its offer is gone or changed.
 * No provider has the job then, so the caller reports the refusal it already
 * has: a conflict would read as an unknown outcome and keep the credits held.
 */
async function readQuotedFallback(
  dependencies: RoutedDispatchDependencies,
  context: ImageGenerationContext,
  fallback: NonNullable<RoutedDispatch['fallback']>,
) {
  try {
    const registration = await assertProviderOfferAvailable(
      dependencies.metadataService.prisma,
      fallback.offerId,
      fallback.provider,
      context.user.organizationId,
    );
    if (
      registration.reviewedProviderContractVersion !== fallback.rateVersion ||
      registration.endpoint !== fallback.endpoint
    )
      throw new ConflictException('Fallback provider contract changed.');
    return registration;
  } catch (error: unknown) {
    if (!(error instanceof ConflictException)) throw error;
    const target = dependencies.getActiveDocument(context) ?? context;
    dependencies.loggerService.warn('Image fallback provider cannot be used', {
      error: getErrorMessage(error),
      ingredientId: target.ingredientData.id,
      offerId: fallback.offerId,
      provider: fallback.provider,
    });
    return null;
  }
}

// A failed poll, transport error or missing id is not a refusal.
// Fal wraps exhausted balance only before its enqueue callback fires.
function isSubmissionRefusal(provider: string, error: unknown): boolean {
  if (provider === 'fal')
    return error instanceof FalOutOfCreditError && !!error.providerBalance;
  return (
    provider === 'replicate' && error instanceof ReplicateSubmissionRefusedError
  );
}
