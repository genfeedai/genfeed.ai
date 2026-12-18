import { BeatApiVideoGenerationProviderAdapter } from '@api/collections/videos/services/providers/beatapi-video-generation-provider.adapter';
import {
  FalVideoGenerationProviderAdapter,
  prepareFalVideoDispatch,
} from '@api/collections/videos/services/providers/fal-video-generation-provider.adapter';
import { FliqVideoGenerationProviderAdapter } from '@api/collections/videos/services/providers/fliq-video-generation-provider.adapter';
import { HeyGenVideoGenerationProviderAdapter } from '@api/collections/videos/services/providers/heygen-video-generation-provider.adapter';
import { HiggsFieldVideoGenerationProviderAdapter } from '@api/collections/videos/services/providers/higgsfield-video-generation-provider.adapter';
import { KlingAiVideoGenerationProviderAdapter } from '@api/collections/videos/services/providers/klingai-video-generation-provider.adapter';
import { ReplicateVideoGenerationProviderAdapter } from '@api/collections/videos/services/providers/replicate-video-generation-provider.adapter';
import { VoyagerVideoGenerationProviderAdapter } from '@api/collections/videos/services/providers/voyager-video-generation-provider.adapter';
import type {
  DispatchVideoGenerationParams,
  VideoGenerationProviderAdapter,
  VideoGenerationProviderResult,
} from '@api/collections/videos/services/video-generation.types';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

@Traced()
@Injectable()
export class VideoGenerationProviderDispatchService {
  private readonly adapters: readonly VideoGenerationProviderAdapter[];

  constructor(
    klingAiAdapter: KlingAiVideoGenerationProviderAdapter,
    falAdapter: FalVideoGenerationProviderAdapter,
    replicateAdapter: ReplicateVideoGenerationProviderAdapter,
    higgsFieldAdapter: HiggsFieldVideoGenerationProviderAdapter,
    heyGenAdapter: HeyGenVideoGenerationProviderAdapter,
    beatapiAdapter: BeatApiVideoGenerationProviderAdapter,
    fliqAdapter: FliqVideoGenerationProviderAdapter,
    voyagerAdapter: VoyagerVideoGenerationProviderAdapter,
  ) {
    this.adapters = [
      voyagerAdapter,
      beatapiAdapter,
      fliqAdapter,
      klingAiAdapter,
      higgsFieldAdapter,
      heyGenAdapter,
      falAdapter,
      replicateAdapter,
    ];
  }

  prepareFalDispatch(params: DispatchVideoGenerationParams) {
    return this.providerFor(params.model, params.modelProvider) === 'fal'
      ? prepareFalVideoDispatch(params)
      : undefined;
  }

  async dispatch(
    params: DispatchVideoGenerationParams,
  ): Promise<VideoGenerationProviderResult> {
    const adapter = this.adapters.find((candidate) =>
      candidate.supports(params.model, params.modelProvider),
    );
    if (!adapter) {
      throw new Error(`No video provider adapter for model ${params.model}`);
    }
    if (params.byokProvider === 'fliq' && adapter.provider !== 'fliq')
      throw new Error('Fliq credentials require a Fliq video offer');
    return adapter.generate(params);
  }

  providerFor(
    model: string,
    provider?: string,
  ): VideoGenerationProviderAdapter['provider'] | undefined {
    return this.adapters.find((candidate) =>
      candidate.supports(model, provider),
    )?.provider;
  }
}
