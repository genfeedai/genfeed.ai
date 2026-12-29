import { assertProviderOfferAvailable } from '@api/collections/models/utils/assert-provider-offer-available.util';
import { findModelProviderOfferQuote } from '@api/collections/models/utils/model-provider-offer-quote.util';
import { mapProviderOfferInput } from '@api/collections/models/utils/provider-offer-input.util';
import type {
  MusicGenerationPreflightRequest,
  MusicGenerationProvider,
  MusicGenerationProviderAdapter,
  MusicGenerationProviderRequest,
  MusicGenerationProviderResult,
} from '@api/collections/musics/services/music-generation.types';
import { FalMusicGenerationProviderAdapter } from '@api/collections/musics/services/providers/fal-music-generation-provider.adapter';
import { MurekaMusicGenerationProviderAdapter } from '@api/collections/musics/services/providers/mureka-music-generation-provider.adapter';
import { ReplicateMusicGenerationProviderAdapter } from '@api/collections/musics/services/providers/replicate-music-generation-provider.adapter';
import { FalOutOfCreditError } from '@api/services/integrations/fal/errors/fal-out-of-credit.error';
import { ReplicateSubmissionRefusedError } from '@api/services/integrations/replicate/errors/replicate-provider.error';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import type { ModelProvider } from '@genfeedai/contracts';
import { LYRIA_PRO_OFFER } from '@genfeedai/contracts/constants';
import type { RoutedModelDispatch } from '@genfeedai/contracts/interfaces';
import { Traced } from '@libs/tracing/traced';
import { ConflictException, Injectable } from '@nestjs/common';

/**
 * Resolves the music provider adapter for a registry-resolved model and
 * dispatches generation to it. Mirrors the image/video generation provider
 * registries so music gains the same provider-neutral dispatch story.
 */
@Traced()
@Injectable()
export class MusicGenerationProviderRegistryService {
  private readonly adapters: readonly MusicGenerationProviderAdapter[];

  constructor(
    private readonly falAdapter: FalMusicGenerationProviderAdapter,
    murekaAdapter: MurekaMusicGenerationProviderAdapter,
    replicateAdapter: ReplicateMusicGenerationProviderAdapter,
    private readonly prisma: PrismaService,
  ) {
    this.adapters = [falAdapter, murekaAdapter, replicateAdapter];
  }

  supports(model: string, provider?: ModelProvider | string): boolean {
    return this.adapters.some((adapter) => adapter.supports(model, provider));
  }

  providerFor(
    model: string,
    provider?: ModelProvider | string,
  ): MusicGenerationProvider | null {
    return (
      this.adapters.find((candidate) => candidate.supports(model, provider))
        ?.provider ?? null
    );
  }

  assertSupported(
    model: string,
    provider: ModelProvider | string | undefined,
    request: MusicGenerationPreflightRequest,
  ): void {
    this.adapters
      .find((candidate) => candidate.supports(model, provider))
      ?.assertSupported?.(request);
  }

  maxPromptLength(
    model: string,
    provider: ModelProvider | string | undefined,
    request: Omit<MusicGenerationPreflightRequest, 'prompt'>,
  ): number | undefined {
    return this.adapters
      .find((candidate) => candidate.supports(model, provider))
      ?.maxPromptLength?.(request);
  }

  async generate(
    request: MusicGenerationProviderRequest,
  ): Promise<MusicGenerationProviderResult> {
    if (
      request.model === LYRIA_PRO_OFFER.modelKey &&
      !request.apiKeyOverride &&
      request.organizationId
    ) {
      const { organizationId, quote } = request;
      if (quote && quote.modelKey !== request.model)
        throw new ConflictException(
          'Music model changed. Request a fresh quote.',
        );
      // Unmetered installations can have a route without a credit reservation.
      const plan =
        quote ??
        (await findModelProviderOfferQuote(
          this.prisma,
          request.model,
          organizationId,
          { outputs: request.outputs, requests: request.outputs },
        ));
      const route = plan?.routedDispatch;
      if (route && plan) {
        const input = this.falAdapter.prepareInput(request);
        const submit = (target: RoutedModelDispatch, version: string | null) =>
          this.submitOffer(request, organizationId, target, version, input);
        try {
          return await submit(route, plan.rateVersion);
        } catch (error) {
          const refused =
            route.provider === 'replicate'
              ? error instanceof ReplicateSubmissionRefusedError
              : route.provider === 'fal' &&
                error instanceof FalOutOfCreditError &&
                !!error.providerBalance;
          if (!refused || !route.fallback) throw error;
          return submit(route.fallback, route.fallback.rateVersion);
        }
      }
    }
    return this.dispatch(request);
  }

  private async submitOffer(
    request: MusicGenerationProviderRequest,
    organizationId: string,
    route: RoutedModelDispatch,
    version: string | null,
    input: Record<string, unknown>,
  ): Promise<MusicGenerationProviderResult> {
    const registration = await assertProviderOfferAvailable(
      this.prisma,
      route.offerId,
      route.provider,
      organizationId,
    );
    const expected =
      route.provider === 'replicate'
        ? LYRIA_PRO_OFFER.endpoint
        : route.provider === 'fal'
          ? LYRIA_PRO_OFFER.modelKey
          : undefined;
    if (
      registration.endpoint !== expected ||
      registration.key !== route.executionModelKey ||
      registration.endpoint !== route.endpoint ||
      registration.reviewedProviderContractVersion !== version ||
      registration.lifecycle === 'RETIRED'
    )
      throw new ConflictException(
        'Music offer changed. Request a fresh quote.',
      );
    const preparedInput =
      route.provider === 'fal'
        ? input
        : mapProviderOfferInput(
            registration.providerInputSchema,
            { providerInput: input },
            route,
          );
    if (!preparedInput)
      throw new ConflictException('Incompatible music provider input.');
    const result = await this.dispatch({
      ...request,
      modelEndpoint: route.endpoint,
      modelProvider: route.provider,
      preparedInput,
    });
    return {
      ...result,
      provider: route.provider === 'replicate' ? 'replicate' : 'fal',
    };
  }

  private dispatch(
    request: MusicGenerationProviderRequest,
  ): Promise<MusicGenerationProviderResult> {
    const adapter = this.adapters.find((candidate) =>
      candidate.supports(request.model, request.modelProvider),
    );

    if (!adapter) {
      throw new Error(
        `No music generation provider adapter for model: ${request.model}`,
      );
    }

    return adapter.generate(request);
  }
}
