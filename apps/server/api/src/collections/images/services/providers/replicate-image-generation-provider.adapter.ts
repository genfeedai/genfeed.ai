import type {
  ImageGenerationProviderAdapter,
  PreparedImageGenerationProvider,
  ReplicateImageGenerationRequest,
} from '@api/collections/images/services/image-generation.types';
import {
  replicateImageOutputStrategy,
  shouldPollReplicatePrediction,
} from '@api/collections/images/services/providers/replicate-image-generation.helpers';
import { waitForReplicatePrediction } from '@api/collections/images/services/providers/replicate-prediction-waiter.util';
import {
  isReplicateQuotaError,
  ReplicateSubmissionRefusedError,
} from '@api/services/integrations/replicate/errors/replicate-provider.error';
import { ReplicateService } from '@api/services/integrations/replicate/services/replicate.service';
import {
  canReceiveProviderWebhooks,
  isCloudDeployment,
} from '@genfeedai/config';
import {
  isFlux3ImageModel,
  isImageEditModel,
  MODEL_OUTPUT_CAPABILITIES,
  resolveFlux3ReplicateEndpoint,
} from '@genfeedai/contracts/constants';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

const LOCAL_PREDICTION_TIMEOUT_MS = 180_000;

@Traced()
@Injectable()
export class ReplicateImageGenerationProviderAdapter
  implements ImageGenerationProviderAdapter
{
  readonly provider = 'replicate' as const;

  constructor(private readonly replicateService: ReplicateService) {}

  async prepare(
    request: ReplicateImageGenerationRequest,
  ): Promise<PreparedImageGenerationProvider> {
    const isBatchSupported =
      MODEL_OUTPUT_CAPABILITIES[request.model]?.isBatchSupported ?? false;
    const preparedInput =
      request.routedInput ??
      (isFlux3ImageModel(request.model)
        ? request.providerInput
        : (request.compiledDispatch ?? request.providerInput));
    if (!preparedInput)
      throw new Error('Image provider input was not prepared');
    const input = { ...preparedInput };

    // Compiled SeeDream dispatch omits request-scoped batch size. Overlay the
    // official Replicate fields so one provider call still asks for N images.
    if (
      request.compiledDispatch &&
      isBatchSupported &&
      !isImageEditModel(request.model)
    ) {
      Object.assign(input, {
        max_images: request.outputs,
        ...(request.outputs > 1 ? { sequential_image_generation: 'auto' } : {}),
      });
    }

    return {
      tracksSubmissionStarted: true,
      additionalActivityFailure: 'fail',
      additionalFailureLabel:
        'ReplicateService generateImage (additional output)',
      additionalPlaceholderFailureLabel: 'Replicate',
      completionKind: 'poll-multiple',
      failureLabel: 'ReplicateService generateImage',
      generate: async () => {
        const generationId = await this.replicateService
          .generateTextToImage(
            resolveFlux3ReplicateEndpoint(
              request.modelEndpoint ?? request.model,
            ),
            input,
            request.apiKeyOverride,
            request.onProviderSubmissionStarted,
            ...(request.isRoutedOffer || request.isCompletionAwaitedByCaller
              ? ([false] as const)
              : []),
          )
          .catch((error: unknown) => {
            if (
              request.isRoutedOffer &&
              isReplicateQuotaError(error) &&
              (error.statusCode === 402 || error.statusCode === 429)
            ) {
              throw new ReplicateSubmissionRefusedError(error);
            }
            throw error;
          });
        if (!generationId) {
          throw new Error('No generation ID returned from Replicate');
        }
        await request.onExternalJobCreated?.(generationId);
        // Cloud + public webhook URL: leave completion to the Replicate
        // webhook (finishGeneration polls the DB). Local SaaS
        // (GENFEED_CLOUD=true with api.genfeed.localhost) and self-hosted
        // never receive provider webhooks, so poll Replicate and return
        // output URLs for immediate finalize/upload. BYOK predictions never
        // register the platform webhook, so they always poll with the org key.
        const shouldPollForOutput =
          !request.isCompletionAwaitedByCaller &&
          (Boolean(request.isRoutedOffer) ||
            Boolean(request.apiKeyOverride) ||
            shouldPollReplicatePrediction(
              isCloudDeployment(),
              canReceiveProviderWebhooks(),
            ));
        const outputUrls = shouldPollForOutput
          ? await waitForReplicatePrediction(this.replicateService, {
              apiKeyOverride: request.apiKeyOverride,
              onProviderOutput: request.onProviderOutput,
              predictionId: generationId,
              signal: request.abortSignal,
              timeoutMs: LOCAL_PREDICTION_TIMEOUT_MS,
            })
          : undefined;

        return {
          externalId: generationId,
          kind: 'external-id',
          ...(outputUrls ? { outputUrls } : {}),
        };
      },
      outputStrategy: replicateImageOutputStrategy(isBatchSupported),
      trackAdditionalOutputsInResponse: isImageEditModel(request.model),
    };
  }
}
