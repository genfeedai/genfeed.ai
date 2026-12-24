import { MetadataEntity } from '@api/collections/metadata/entities/metadata.entity';
import { WorkflowEngineExecutorHelperService } from '@api/collections/workflows/services/workflow-engine-executor-helper.service';
import { ORBIT_BLOCKOUT_DEFAULT_SECONDS } from '@api/collections/workflows/utils/orbit-blockout.constant';
import { FilesClientService } from '@api/services/files-microservice/client/files-client.service';
import { AuthorizedMediaUrlService } from '@api/services/media-urls/authorized-media-url.service';
import { resolveAssetProcessingUrl } from '@api/services/media-urls/processing-media-url.util';
import {
  IngredientCategory,
  IngredientStatus,
  MetadataExtension,
} from '@genfeedai/contracts';
import {
  ORBIT_BLOCKOUT_MAX_CHARACTERS,
  ORBIT_BLOCKOUT_MOVES,
} from '@genfeedai/contracts/constants';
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
const LABEL_SHAPES = ['box', 'can'] as const;

interface RenderedVideo {
  duration?: number;
  publicUrl: string;
  s3Key: string;
}

/** A node input the effect reads, and the Library category it must be. */
interface EffectSource {
  category: IngredientCategory;
  value: unknown;
}

const videoSource = (value: unknown): EffectSource => ({
  category: IngredientCategory.VIDEO,
  value,
});
const imageSource = (value: unknown): EffectSource => ({
  category: IngredientCategory.IMAGE,
  value,
});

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
   * left); `effect-text-overlay` sets one label on one video;
   * `process-trim` cuts one video to a time range;
   * `effect-label-composite` paints label artwork over the marker on a
   * product in one video; `orbitBlockout` draws a guide video of a camera
   * turning around the characters. Each stores the result as a new Library video, so
   * the next node reads it like a clip.
   */
  register(engine: WorkflowEngine): void {
    const files = this.filesClientService;
    if (!files) return;
    this.registerOrbitBlockout(engine, files);
    this.registerTrim(engine, files);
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
        return this.runVideoEffect(
          node,
          context,
          sources.map(videoSource),
          (urls, outputKey) =>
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
          [videoSource(inputs.get('video') ?? inputs.get('media'))],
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
    engine.registerExecutor(
      'effect-label-composite',
      async (node, inputs, context) => {
        const label = inputs.get('label');
        const marker = inputs.get('marker');
        if (!label || !marker)
          throw new Error(
            'effect-label-composite needs the label artwork and its marker',
          );
        const shape = pickOption(
          this.helper.getOptionalStringInput(inputs, 'shape') ??
            this.helper.readConfigString(node.config, 'shape'),
          LABEL_SHAPES,
          'Label shape must be can or box',
        );
        if (!shape)
          throw new Error('effect-label-composite needs the product shape');
        return this.runVideoEffect(
          node,
          context,
          [
            videoSource(inputs.get('video') ?? inputs.get('media')),
            imageSource(label),
            imageSource(marker),
          ],
          ([videoUrl, labelUrl, markerUrl], outputKey) =>
            files.labelComposite({
              labelUrl: labelUrl as string,
              markerUrl: markerUrl as string,
              outputKey,
              shape,
              videoUrl: videoUrl as string,
            }),
        );
      },
    );
  }

  private registerTrim(
    engine: WorkflowEngine,
    files: FilesClientService,
  ): void {
    engine.registerExecutor('process-trim', async (node, inputs, context) => {
      const startTime = Number(
        inputs.get('startTime') ?? node.config.startTime ?? 0,
      );
      const endTime =
        typeof node.config.endTime === 'number'
          ? node.config.endTime
          : undefined;
      if (
        !Number.isFinite(startTime) ||
        startTime < 0 ||
        (endTime !== undefined && endTime <= startTime)
      )
        throw new Error(
          'process-trim needs a start time of 0 or more and an end time after it',
        );
      return this.runVideoEffect(
        node,
        context,
        [videoSource(inputs.get('video') ?? inputs.get('media'))],
        ([url], outputKey) =>
          files.trimVideo({
            ...(endTime === undefined ? {} : { endTime }),
            outputKey,
            startTime,
            videoUrl: url as string,
          }),
      );
    });
  }

  private registerOrbitBlockout(
    engine: WorkflowEngine,
    files: FilesClientService,
  ): void {
    engine.registerExecutor('orbitBlockout', async (node, inputs, context) => {
      const characters = Number(
        inputs.get('characters') ?? node.config.characters ?? 1,
      );
      if (
        !Number.isInteger(characters) ||
        characters < 1 ||
        characters > ORBIT_BLOCKOUT_MAX_CHARACTERS
      )
        throw new Error(
          `A blockout shows 1 to ${ORBIT_BLOCKOUT_MAX_CHARACTERS} main characters`,
        );
      const move =
        pickOption(
          this.helper.getOptionalStringInput(inputs, 'move') ??
            this.helper.readConfigString(node.config, 'move'),
          ORBIT_BLOCKOUT_MOVES,
          `Blockout move must be ${ORBIT_BLOCKOUT_MOVES.join(', ')}`,
        ) ?? 'snap';
      const number = (key: string, fallback: number) =>
        this.helper.getOptionalNumberConfig(node.config, key, fallback);
      return this.storeVideo(
        {
          brandId: this.helper.getRequiredBrandId(node),
          organizationId: context.organizationId,
          userId: context.userId,
        },
        (outputKey) =>
          files.orbitBlockout({
            characters,
            durationSeconds: number('duration', ORBIT_BLOCKOUT_DEFAULT_SECONDS),
            height: number('height', 1280),
            move,
            outputKey,
            width: number('width', 720),
          }),
      );
    });
  }

  /**
   * Runs one files-service video effect on Library media and stores its
   * output as a new video. The first source is the video the output derives
   * from; every source must belong to the output's brand.
   */
  private async runVideoEffect(
    node: ExecutableNode,
    context: { organizationId: string; userId: string },
    sources: readonly EffectSource[],
    render: (urls: string[], outputKey: string) => Promise<RenderedVideo>,
  ): Promise<{ id: string; status: IngredientStatus; videoUrl: string }> {
    const assets = await Promise.all(
      sources.map(({ category, value }) =>
        this.helper.requireMediaAsset(value, context.organizationId, [
          category,
        ]),
      ),
    );
    const [first] = assets;
    if (!first) throw new Error(`${node.type} needs a source video`);
    const brandId =
      this.helper.readConfigString(node.config, 'brandId') ?? first.brandId;
    if (assets.some((asset) => asset.brandId !== brandId))
      throw new Error('Every source must belong to the brand');
    return this.storeVideo(
      {
        brandId,
        organizationId: context.organizationId,
        parentIngredientId: first.id,
        references: assets.map((asset) => asset.id),
        userId: context.userId,
      },
      async (outputKey) =>
        render(
          await Promise.all(
            assets.map((asset) =>
              this.processingMediaUrl(context.organizationId, asset),
            ),
          ),
          outputKey,
        ),
    );
  }

  /** Renders a video and stores it in the Library; a failed render fails its record. */
  private async storeVideo(
    output: {
      brandId: string;
      organizationId: string;
      parentIngredientId?: string;
      references?: string[];
      userId: string;
    },
    render: (outputKey: string) => Promise<RenderedVideo>,
  ): Promise<{ id: string; status: IngredientStatus; videoUrl: string }> {
    const pending = await this.helper.createWorkflowOutputIngredient({
      ...output,
      category: IngredientCategory.VIDEO,
      extension: MetadataExtension.MP4,
    });
    try {
      const result = await render(`${pending.ingredientId}.mp4`);
      await this.helper.patchMetadata(
        pending.metadataId,
        new MetadataEntity({ duration: result.duration }),
      );
      await this.helper.completeOutput(
        pending.ingredientId,
        output.organizationId,
        { s3Key: result.s3Key },
      );
      return {
        id: pending.ingredientId,
        status: IngredientStatus.GENERATED,
        videoUrl: this.helper.buildVideoIngredientUrl(pending.ingredientId),
      };
    } catch (error) {
      await this.helper.failOutput(pending.ingredientId, output.organizationId);
      throw error;
    }
  }
}
