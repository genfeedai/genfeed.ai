import type {
  ReplicateVideoGenerationParams,
  VideoGenerationProviderAdapter,
  VideoGenerationProviderResult,
} from '@api/collections/videos/services/video-generation.types';
import { ReplicateService } from '@api/services/integrations/replicate/services/replicate.service';
import {
  assertRequiredSchemaInput,
  replicateModelIdToSlug,
} from '@api/services/prompt-builder/utils/replicate-schema.util';
import { ModelProvider } from '@genfeedai/contracts';
import { MODEL_KEYS } from '@genfeedai/contracts/constants';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

@Traced()
@Injectable()
export class ReplicateVideoGenerationProviderAdapter
  implements VideoGenerationProviderAdapter
{
  readonly provider = 'replicate' as const;

  constructor(private readonly replicateService: ReplicateService) {}

  supports(_model: string, provider?: ModelProvider | string): boolean {
    return !provider || provider === ModelProvider.REPLICATE;
  }

  /**
   * Submits Replicate video predictions asynchronously (including routed
   * offers) with completion webhooks enabled and returns immediately for
   * durable webhook + poll-queue completion. Synchronous in-request polling
   * blocks past HTTP/MCP/ALB timeouts, triggers duplicate retries, and
   * prematurely cancels long-running video models such as HappyWan.
   */
  async generate(
    params: ReplicateVideoGenerationParams,
  ): Promise<VideoGenerationProviderResult> {
    this.assertHailuoFirstFrame(params);
    const completionArgs: [boolean?, string?] =
      params.isCompletionAwaitedByCaller
        ? [false]
        : params.workflowContinuationId
          ? [true, params.workflowContinuationId]
          : [];
    const externalId = await this.replicateService.generateTextToVideo(
      params.modelEndpoint ?? params.model,
      params.promptParams,
      params.apiKeyOverride,
      params.onProviderSubmissionStarted,
      ...completionArgs,
    );
    return {
      completion: 'polling',
      externalId,
      provider: this.provider,
    };
  }

  private assertHailuoFirstFrame(params: ReplicateVideoGenerationParams): void {
    if (
      !this.isHailuo23Fast(params.model) &&
      !this.isHailuo23Fast(params.modelEndpoint ?? '')
    ) {
      return;
    }
    assertRequiredSchemaInput(
      MODEL_KEYS.REPLICATE_MINIMAX_HAILUO_2_3_FAST,
      params.promptParams,
      params.modelInputSchema,
    );
  }

  private isHailuo23Fast(modelId: string): boolean {
    return replicateModelIdToSlug(modelId) === 'hailuo-2.3-fast';
  }
}
