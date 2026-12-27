import type {
  DispatchVideoGenerationParams,
  VideoGenerationProviderAdapter,
  VideoGenerationProviderResult,
} from '@api/collections/videos/services/video-generation.types';
import { VoyagerService } from '@api/services/integrations/voyager/voyager.service';
import { Traced } from '@libs/tracing/traced';
import { BadRequestException, Injectable } from '@nestjs/common';

const VOYAGER_MODEL_PREFIX = 'voyager/';

/** `voyager/seedance-2.0` is Voyager's `seedance-2.0`; an explicit endpoint wins. */
function voyagerModelId(params: DispatchVideoGenerationParams): string {
  const key = params.modelEndpoint ?? params.model;
  return key.startsWith(VOYAGER_MODEL_PREFIX)
    ? key.slice(VOYAGER_MODEL_PREFIX.length)
    : key;
}

/**
 * Voyager video, BYOK only. Voyager's terms forbid reselling access, so there
 * is no platform key: a dispatch without the org's own key is refused before
 * any request leaves.
 *
 * Voyager names the shared inputs the same way on every video model
 * (`prompt`, `duration_seconds`, `image`, `aspect_ratio`, `resolution`,
 * `generate_audio`), read from the model input schemas on 2026-12-06.
 */
@Traced()
@Injectable()
export class VoyagerVideoGenerationProviderAdapter
  implements VideoGenerationProviderAdapter
{
  readonly provider = 'voyager' as const;

  constructor(private readonly voyager: VoyagerService) {}

  supports(model: string, provider?: string): boolean {
    return provider === 'voyager' || model.startsWith(VOYAGER_MODEL_PREFIX);
  }

  async generate(
    params: DispatchVideoGenerationParams,
  ): Promise<VideoGenerationProviderResult> {
    if (!params.apiKeyOverride)
      throw new BadRequestException(
        'Voyager models run on your own Voyager API key. Add it under Settings, Integrations.',
      );
    const input: Record<string, unknown> = {
      ...params.promptParams,
      prompt: params.prompt,
      ...(params.duration ? { duration_seconds: params.duration } : {}),
      ...(params.imageUrl ? { image: params.imageUrl } : {}),
    };
    const submitted = await this.voyager.submitJob(
      {
        input,
        model: voyagerModelId(params),
        operation: params.imageUrl ? 'image-to-video' : 'text-to-video',
      },
      {
        apiKey: params.apiKeyOverride,
        idempotencyKey: params.idempotencyKey,
        onQueued: (jobId) => params.onProviderJobQueued?.(jobId),
        onSubmissionStarted: params.onProviderSubmissionStarted,
        signal: params.abortSignal,
      },
    );
    // A job that outlives the create request is finished by the Voyager poll queue.
    return submitted.outputUrl
      ? {
          completion: 'remote-output',
          externalId: submitted.outputUrl,
          provider: this.provider,
        }
      : {
          completion: 'polling',
          externalId: submitted.jobId,
          provider: this.provider,
        };
  }
}
