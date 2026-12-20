import { PollUntilService } from '@api/shared/services/poll-until/poll-until.service';
import { ConfigService } from '@libs/config/config.service';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { CallerUtil } from '@libs/utils/caller/caller.util';
import { Injectable } from '@nestjs/common';
import type apiFactory from 'api';

const LEONARDO_SPEC = '@leonardoai/v1.0#4ulvmzgnmb4k0che';

const IMAGE_TIMEOUT_MS = 180_000;

@Traced()
@Injectable()
export class LeonardoAIService {
  private readonly constructorName: string = String(this.constructor.name);

  private sdk?: ReturnType<typeof apiFactory>;

  private readonly dimensions = {
    '1024:1024': {
      height: 1024,
      width: 1024,
    },
    '1080:1920': {
      height: 1344,
      width: 768,
    },
    '1920:1080': {
      height: 768,
      width: 1344,
    },
  };

  constructor(
    private readonly configService: ConfigService,
    private readonly loggerService: LoggerService,
    private readonly pollUntilService: PollUntilService,
  ) {}

  private async getSdkForRequest(apiKeyOverride?: string) {
    // Keep the OpenAPI client generator out of the API and worker boot graphs.
    const { default: createClient } = await import('api');
    if (!this.sdk) {
      const managed = createClient(LEONARDO_SPEC);
      managed.auth(this.configService.get('LEONARDO_KEY'));
      this.sdk = managed;
    }

    if (!apiKeyOverride) {
      return this.sdk;
    }

    const sdk = createClient(LEONARDO_SPEC);
    sdk.auth(apiKeyOverride);
    return sdk;
  }

  private async getGenerationById(
    generationId: string,
    sdk: ReturnType<typeof apiFactory>,
  ) {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;
    this.loggerService.log(`${url} started`);

    const res = await sdk.getGenerationById({ id: generationId });
    return res.data.generations_by_pk.generated_images[0].id;
  }

  /** The URL of a submitted image once it is finished. Throws when none comes. */
  public async waitForImage(
    generationId: string,
    apiKeyOverride?: string,
  ): Promise<string> {
    const sdk = await this.getSdkForRequest(apiKeyOverride);
    const { value: generation } = await this.pollUntilService.poll(
      async () => {
        const res = await sdk.getGenerationById({ id: generationId });
        return res.data.generations_by_pk;
      },
      (current) =>
        current?.status === 'COMPLETE' || current?.status === 'FAILED',
      { timeoutMs: IMAGE_TIMEOUT_MS },
    );

    const imageUrl = generation.generated_images?.[0]?.url;
    if (generation.status === 'FAILED' || !imageUrl) {
      throw new Error(`Leonardo generation ${generationId} made no image`);
    }
    return imageUrl;
  }

  public async generateImage(
    prompt: string,
    options?: {
      width: number;
      height: number;
      style: string;
      reference?: string;
    },
    apiKeyOverride?: string,
  ) {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;

    const dimensionKey =
      options?.width && options?.height
        ? `${options.width}:${options.height}`
        : null;

    const width =
      dimensionKey && dimensionKey in this.dimensions
        ? this.dimensions[dimensionKey as keyof typeof this.dimensions]?.width
        : null;
    const height =
      dimensionKey && dimensionKey in this.dimensions
        ? this.dimensions[dimensionKey as keyof typeof this.dimensions]?.height
        : null;

    try {
      this.loggerService.log(`${url} started`);

      const sdk = await this.getSdkForRequest(apiKeyOverride);

      const generationData = {
        height,
        modelId: 'b24e16ff-06e3-43eb-8d33-4416c2d75876',

        num_images: 1,
        presetStyle: options?.style?.toUpperCase() || 'ANIME',
        prompt,
        sd_version: 'v3',
        width,
      };

      const res = await sdk.createGeneration(generationData);

      if (res.status !== 200) {
        this.loggerService.error(`${url} failed`, res.error);
        throw res.error;
      }

      return res.data.sdGenerationJob.generationId;
    } catch (error: unknown) {
      this.loggerService.error(`${url} failed`, error);
    }
  }

  public async generateImageToVideo(
    prompt: string,
    generationId?: string,
    apiKeyOverride?: string,
  ) {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;

    try {
      this.loggerService.log(`${url} started for ${generationId}`);

      const sdk = await this.getSdkForRequest(apiKeyOverride);

      if (!generationId) {
        throw new Error('Generation ID is required');
      }

      const imageId = generationId?.startsWith('img')
        ? generationId
        : await this.getGenerationById(generationId, sdk);

      const res = await sdk.createImageToVideoGeneration({
        imageId,
        imageType: 'GENERATED',
        prompt,
      });

      return res.data.sdGenerationJob.generationId;
    } catch (error: unknown) {
      this.loggerService.error(`${url} failed`, error);
    }
  }

  public async generateTextToVideo(prompt: string, apiKeyOverride?: string) {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;

    try {
      this.loggerService.log(`${url} started`);

      const sdk = await this.getSdkForRequest(apiKeyOverride);

      const res = await sdk.createVideoGeneration({ prompt });

      return res.data.sdGenerationJob.generationId;
    } catch (error: unknown) {
      this.loggerService.error(`${url} failed`, error);
    }
  }

  public async reworkImage(
    prompt: string,
    imageId: string,
    apiKeyOverride?: string,
  ) {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;

    try {
      this.loggerService.log(`${url} started for ${imageId}`);

      const sdk = await this.getSdkForRequest(apiKeyOverride);

      const res = await sdk.createReworkGeneration({
        imageId,
        prompt,
      });

      return res.data.sdGenerationJob.generationId;
    } catch (error: unknown) {
      this.loggerService.error(`${url} failed`, error);
    }
  }
}
