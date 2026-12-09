import { MetadataEntity } from '@api/collections/metadata/entities/metadata.entity';
import { WorkflowEngineExecutorHelperService } from '@api/collections/workflows/services/workflow-engine-executor-helper.service';
import { FilesClientService } from '@api/services/files-microservice/client/files-client.service';
import { AuthorizedMediaUrlService } from '@api/services/media-urls/authorized-media-url.service';
import { resolveAssetProcessingUrl } from '@api/services/media-urls/processing-media-url.util';
import {
  IngredientCategory,
  IngredientStatus,
  MetadataExtension,
} from '@genfeedai/contracts';
import type {
  ExecutableNode,
  WorkflowEngine,
} from '@genfeedai/workflows/engine';
import { ConfigService } from '@libs/config/config.service';
import { Traced } from '@libs/tracing/traced';
import { Injectable, Optional } from '@nestjs/common';

const SPLIT_SCREEN_LAYOUTS = ['horizontal', 'vertical'] as const;
const SPLIT_AUDIO_SOURCES = ['first', 'none', 'second'] as const;
const TEXT_POSITIONS = ['bottom', 'center', 'top'] as const;

/** Returns the value as one of the allowed options, or throws with `message`. */
function pickOption<T extends string>(
  value: string | undefined,
  allowed: readonly T[],
  message: string,
): T | undefined {
  if (!value) return undefined;
  const match = allowed.find((option) => option === value);
  if (match === undefined) throw new Error(message);
  return match;
}

@Traced()
@Injectable()
export class WorkflowVideoEffectExecutorRegistrarService {
  constructor(
    private readonly helper: WorkflowEngineExecutorHelperService,
    private readonly configService: ConfigService,
    @Optional() private readonly filesClientService?: FilesClientService,
    @Optional()
    private readonly authorizedMediaUrls?: AuthorizedMediaUrlService,
  ) {}

  private processingMediaUrl(
    organizationId: string,
    asset: {
      id: string;
      objectKey?: string;
      storageKey: string;
      storageType: string;
    },
  ): Promise<string> {
    return resolveAssetProcessingUrl(
      {
        authorizedMediaUrls: this.authorizedMediaUrls,
        configService: this.configService,
        filesClientService: this.filesClientService,
      },
      organizationId,
      asset,
    );
  }

  /**
   * `effect-split-screen` stacks two videos into one frame (first on top or
   * left); `effect-text-overlay` sets one label on one video. Each stores the
   * result as a new Library video, so the next node reads it like a clip.
   */
  register(engine: WorkflowEngine): void {
    const files = this.filesClientService;
    if (!files) return;
    engine.registerExecutor(
      'effect-split-screen',
      async (node, inputs, context) => {
        const sources = Array.isArray(inputs.get('videos'))
          ? (inputs.get('videos') as unknown[])
          : [];
        if (sources.length !== 2)
          throw new Error('effect-split-screen needs exactly two videos');
        const layout = pickOption(
          this.helper.readConfigString(node.config, 'layout'),
          SPLIT_SCREEN_LAYOUTS,
          'Split screen layout must be horizontal or vertical',
        );
        const audioFrom = pickOption(
          this.helper.readConfigString(node.config, 'audioFrom'),
          SPLIT_AUDIO_SOURCES,
          'Split screen audioFrom must be first, second or none',
        );
        return this.runVideoEffect(node, context, sources, (urls, outputKey) =>
          files.splitScreen({
            ...(audioFrom ? { audioFrom } : {}),
            height: this.helper.getOptionalNumberConfig(
              node.config,
              'height',
              1920,
            ),
            ...(layout ? { layout } : {}),
            outputKey,
            urls: [urls[0] as string, urls[1] as string],
            width: this.helper.getOptionalNumberConfig(
              node.config,
              'width',
              1080,
            ),
          }),
        );
      },
    );
    engine.registerExecutor(
      'effect-text-overlay',
      async (node, inputs, context) => {
        const text =
          this.helper.getOptionalStringInput(inputs, 'text') ??
          this.helper.readConfigString(node.config, 'text');
        if (!text?.trim())
          throw new Error('effect-text-overlay needs the text to set');
        const position = pickOption(
          this.helper.readConfigString(node.config, 'position'),
          TEXT_POSITIONS,
          'Text position must be top, center or bottom',
        );
        const fontColor = this.helper.readConfigString(
          node.config,
          'textColor',
        );
        return this.runVideoEffect(
          node,
          context,
          [inputs.get('video') ?? inputs.get('media')],
          ([url], outputKey) =>
            files.textOverlay({
              ...(fontColor ? { fontColor } : {}),
              fontSize: this.helper.getOptionalNumberConfig(
                node.config,
                'fontSize',
                48,
              ),
              outputKey,
              ...(position ? { position } : {}),
              text,
              videoUrl: url as string,
            }),
        );
      },
    );
  }

  /** Runs one files-service video effect on Library videos and stores its output as a new video. */
  private async runVideoEffect(
    node: ExecutableNode,
    context: { organizationId: string; userId: string },
    sources: readonly unknown[],
    render: (
      urls: string[],
      outputKey: string,
    ) => Promise<{ duration?: number; publicUrl: string; s3Key: string }>,
  ): Promise<{ id: string; status: IngredientStatus; videoUrl: string }> {
    const assets = await Promise.all(
      sources.map((source) =>
        this.helper.requireMediaAsset(source, context.organizationId, [
          IngredientCategory.VIDEO,
        ]),
      ),
    );
    const [first] = assets;
    if (!first) throw new Error(`${node.type} needs a source video`);
    const brandId =
      this.helper.readConfigString(node.config, 'brandId') ?? first.brandId;
    if (assets.some((asset) => asset.brandId !== brandId))
      throw new Error('Every source video must belong to the brand');
    const pending = await this.helper.createWorkflowOutputIngredient({
      brandId,
      category: IngredientCategory.VIDEO,
      extension: MetadataExtension.MP4,
      organizationId: context.organizationId,
      parentIngredientId: first.id,
      references: assets.map((asset) => asset.id),
      userId: context.userId,
    });
    try {
      const urls = await Promise.all(
        assets.map((asset) =>
          this.processingMediaUrl(context.organizationId, asset),
        ),
      );
      const result = await render(urls, `${pending.ingredientId}.mp4`);
      await this.helper.patchMetadata(
        pending.metadataId,
        new MetadataEntity({
          duration: result.duration,
          publicUrl: result.publicUrl,
          s3Key: result.s3Key,
        }),
      );
      await this.helper.completeOutput(
        pending.ingredientId,
        context.organizationId,
        { s3Key: result.s3Key },
      );
      return {
        id: pending.ingredientId,
        status: IngredientStatus.GENERATED,
        videoUrl: this.helper.buildVideoIngredientUrl(pending.ingredientId),
      };
    } catch (error) {
      await this.helper.failOutput(
        pending.ingredientId,
        context.organizationId,
      );
      throw error;
    }
  }
}
