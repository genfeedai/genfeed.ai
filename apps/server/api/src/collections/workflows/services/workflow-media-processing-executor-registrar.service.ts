import { BrandCoverStyleService } from '@api/collections/brands/services/brand-cover-style.service';
import { CaptionsService } from '@api/collections/captions/services/captions.service';
import { IngredientsService } from '@api/collections/ingredients/services/ingredients.service';
import { MetadataEntity } from '@api/collections/metadata/entities/metadata.entity';
import { MetadataService } from '@api/collections/metadata/services/metadata.service';
import { MusicsService } from '@api/collections/musics/services/musics.service';
import { AvatarVideoGenerationService } from '@api/collections/videos/services/avatar-video-generation.service';
import { VideoQaContinuityResolverService } from '@api/collections/workflows/services/video-qa-continuity-resolver.service';
import { WorkflowEngineExecutorHelperService } from '@api/collections/workflows/services/workflow-engine-executor-helper.service';
import {
  ANNOTATION_SOURCE_MAX_BYTES,
  readStreamCapped,
  renderAnnotatedImage,
} from '@api/collections/workflows/utils/annotation-image-render.util';
import { buildCaptionBurnStyleFromConfig } from '@api/collections/workflows/utils/caption-burn-style.util';
import { FilesClientService } from '@api/services/files-microservice/client/files-client.service';
import { FileQueueService } from '@api/services/files-microservice/queue/file-queue.service';
import { HeyGenSubmissionRejectedError } from '@api/services/integrations/heygen/errors/heygen-submission-rejected.error';
import { AuthorizedMediaUrlService } from '@api/services/media-urls/authorized-media-url.service';
import {
  resolveAssetProcessingUrl,
  resolveIngredientProcessingUrl,
} from '@api/services/media-urls/processing-media-url.util';
import { VideoStitchService } from '@api/services/video-stitch/video-stitch.service';
import type { VideoStitchRequest } from '@api/services/video-stitch/video-stitch.types';
import { WhisperService } from '@api/services/whisper/whisper.service';
import { SharedService } from '@api/shared/services/shared/shared.service';
import {
  CaptionFormat,
  CaptionLanguage,
  FileInputType,
  IngredientCategory,
  IngredientOrigin,
  IngredientStatus,
  MetadataExtension,
  MusicSourceType,
  TransformationCategory,
} from '@genfeedai/contracts';
import type { CoverTitlePlacement } from '@genfeedai/contracts/interfaces';
import {
  createVideoQaExecutor,
  createVideoStitchExecutor,
  type ExecutableNode,
  prepareAnnotationShapes,
  type VideoStitchProcessorParams,
  type WorkflowEngine,
} from '@genfeedai/workflows/engine';
import { ConfigService } from '@libs/config/config.service';
import { Traced } from '@libs/tracing/traced';
import { getUserRoomName } from '@libs/websockets/room-name.util';
import { Injectable, Optional } from '@nestjs/common';

const HTTP_PROTOCOL_PREFIX_PATTERN = /^https?:\/\//i;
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

/** Maps a workflow videoStitch step onto the stitch service. */
export function toWorkflowStitchRequest(
  params: VideoStitchProcessorParams,
  brandId: string,
  clipIds: string[],
): VideoStitchRequest {
  return {
    brandId,
    callerKind: 'workflow',
    clipIds,
    idempotencyKey: `workflow:${params.runId}:${params.nodeId}`,
    organizationId: params.organizationId,
    ...(params.parentId ? { parentId: params.parentId } : {}),
    ...(params.providerData ? { providerData: params.providerData } : {}),
    ...(params.executionId ? { workflowExecutionId: params.executionId } : {}),
    settings: {
      ...(params.isEndCardEnabled === false ? { isEndCardEnabled: false } : {}),
      transition: params.transition,
      ...(params.transitionDuration !== undefined
        ? { transitionDuration: params.transitionDuration }
        : {}),
    },
    userId: params.userId,
  };
}

@Traced()
@Injectable()
export class WorkflowMediaProcessingExecutorRegistrarService {
  constructor(
    private readonly helper: WorkflowEngineExecutorHelperService,
    private readonly configService: ConfigService,
    @Optional()
    private readonly avatarVideoGenerationService?: AvatarVideoGenerationService,
    @Optional() private readonly captionsService?: CaptionsService,
    @Optional() private readonly fileQueueService?: FileQueueService,
    @Optional() private readonly filesClientService?: FilesClientService,
    @Optional() private readonly ingredientsService?: IngredientsService,
    @Optional() private readonly metadataService?: MetadataService,
    @Optional() private readonly musicsService?: MusicsService,
    @Optional() private readonly sharedService?: SharedService,
    @Optional() private readonly whisperService?: WhisperService,
    @Optional()
    private readonly continuityResolver?: VideoQaContinuityResolverService,
    @Optional() private readonly videoStitchService?: VideoStitchService,
    @Optional()
    private readonly authorizedMediaUrls?: AuthorizedMediaUrlService,
    @Optional()
    private readonly brandCoverStyleService?: BrandCoverStyleService,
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

  register(engine: WorkflowEngine): void {
    this.registerAnnotationExecutor(engine);
    this.registerAvatarVideoExecutor(engine);
    this.registerBrandCoverExecutor(engine);
    this.registerCaptionsExecutor(engine);
    this.registerMusicSourceExecutor(engine);
    this.registerSoundOverlayExecutor(engine);
    this.registerVideoEffectExecutors(engine);
    this.registerVideoFrameExtractExecutor(engine);
    this.registerVideoQaExecutor(engine);
    this.registerVideoStitchExecutor(engine);
    this.registerDirectMediaInputExecutors(engine);
  }

  /** Draws the saved annotation shapes over one Library image and stores the result as a new image. */
  private registerAnnotationExecutor(engine: WorkflowEngine): void {
    const files = this.filesClientService;
    if (!files) {
      return;
    }

    engine.registerExecutor('annotation', async (node, inputs, context) => {
      // Shapes are checked before any asset is read or output exists.
      const shapes = prepareAnnotationShapes(node.config.annotations);
      const source = await this.helper.requireMediaAsset(
        inputs.get('image') ?? node.config.image,
        context.organizationId,
        [IngredientCategory.IMAGE, IngredientCategory.AVATAR],
      );
      const brandId =
        this.helper.readConfigString(node.config, 'brandId') ?? source.brandId;
      if (brandId !== source.brandId) {
        throw new Error('Annotation brand must match the source image');
      }

      const stream = await files.getFileFromS3(
        source.storageKey,
        source.storageType,
      );
      const rendered = await renderAnnotatedImage(
        await readStreamCapped(stream, ANNOTATION_SOURCE_MAX_BYTES),
        shapes,
        files,
      );

      const pending = await this.helper.createWorkflowOutputIngredient({
        brandId,
        category: IngredientCategory.IMAGE,
        extension: MetadataExtension.PNG,
        organizationId: context.organizationId,
        parentIngredientId: source.id,
        references: [source.id],
        userId: context.userId,
      });
      try {
        const uploaded = await files.uploadToS3(
          pending.ingredientId,
          'images',
          {
            contentType: 'image/png',
            data: rendered.data,
            type: FileInputType.BUFFER,
          },
        );
        if (typeof uploaded.s3Key !== 'string' || !uploaded.s3Key) {
          throw new Error('Annotated image upload returned no object key');
        }
        await this.helper.patchMetadata(
          pending.metadataId,
          new MetadataEntity({
            height: rendered.height,
            publicUrl: uploaded.publicUrl,
            s3Key: uploaded.s3Key,
            width: rendered.width,
          }),
        );
        await this.helper.completeOutput(
          pending.ingredientId,
          context.organizationId,
          { s3Key: uploaded.s3Key },
        );
        return {
          id: pending.ingredientId,
          image: this.helper.buildImageIngredientUrl(pending.ingredientId),
          status: IngredientStatus.GENERATED,
        };
      } catch (error) {
        await this.helper.failOutput(
          pending.ingredientId,
          context.organizationId,
        );
        throw error;
      }
    });
  }

  private registerDirectMediaInputExecutors(engine: WorkflowEngine): void {
    engine.registerExecutor('input-image', async (node, _inputs, context) =>
      this.resolveDirectMediaInput(node, 'image', context.organizationId),
    );
    engine.registerExecutor('input-video', async (node, _inputs, context) =>
      this.resolveDirectMediaInput(node, 'video', context.organizationId),
    );
  }

  /**
   * A Library image or video is fetched through a fresh grant for its
   * ingredient, never through the URL saved in the node: that URL is the
   * unsigned CDN path (403 for a private asset) or a grant that has expired.
   */
  private async resolveDirectMediaInput(
    node: ExecutableNode,
    defaultCategory: 'image' | 'video',
    organizationId: string,
  ): Promise<string> {
    const source = this.helper.readConfigString(node.config, 'source');
    const itemId = this.helper.readConfigString(node.config, 'itemId');
    const itemCategory =
      source === 'brand-references' && defaultCategory === 'video'
        ? 'video'
        : (this.helper.readConfigString(node.config, 'itemCategory') ??
          defaultCategory);

    if (
      this.configService.isAuthorizedMediaDeliveryEnabled &&
      source !== 'url' &&
      (source !== 'brand-references' || defaultCategory === 'video') &&
      itemId &&
      (itemCategory === 'image' || itemCategory === 'video')
    ) {
      return resolveIngredientProcessingUrl(
        {
          authorizedMediaUrls: this.authorizedMediaUrls,
          configService: this.configService,
        },
        organizationId,
        itemId,
        itemCategory === 'video' ? 'videos' : 'images',
      );
    }

    return this.helper.resolveConfiguredMediaInput(node, defaultCategory);
  }

  private registerAvatarVideoExecutor(engine: WorkflowEngine): void {
    const avatarVideoGenerationService = this.avatarVideoGenerationService;

    if (!avatarVideoGenerationService) {
      return;
    }

    engine.registerExecutor('aiAvatarVideo', async (node, inputs, context) => {
      const script = this.helper.getRequiredStringInput(inputs, 'script');
      let continuationId: string | undefined;
      let result: Awaited<
        ReturnType<AvatarVideoGenerationService['generateAvatarVideo']>
      >;
      try {
        result = await avatarVideoGenerationService.generateAvatarVideo(
          {
            aspectRatio: this.helper.getAspectRatioConfig(
              node.config.aspectRatio,
            ),
            audioUrl: this.helper.getOptionalStringInput(inputs, 'audioUrl'),
            clonedVoiceId: this.helper.getOptionalStringInput(
              inputs,
              'clonedVoiceId',
            ),
            photoUrl: this.helper.getOptionalStringInput(inputs, 'photoUrl'),
            text: script,
            useIdentity:
              node.config.useIdentityDefaults === undefined
                ? true
                : Boolean(node.config.useIdentityDefaults),
          },
          {
            brandId: this.helper.readConfigString(node.config, 'brandId'),
            organizationId: context.organizationId,
            userId: context.userId,
          },
          async (ingredientId) => {
            const continuation = await this.helper.createProviderContinuation({
              actionId: 'aiAvatarVideo',
              context,
              ingredientId,
              node,
              provider: 'heygen',
            });
            continuationId = continuation.continuationId;
          },
        );
      } catch (error: unknown) {
        if (continuationId && error instanceof HeyGenSubmissionRejectedError) {
          await this.helper.failProviderContinuationSubmission({
            continuationId,
            error: error.message,
            organizationId: context.organizationId,
          });
        }
        throw error;
      }
      if (!continuationId) {
        throw new Error(
          'Avatar provider submitted without a durable workflow continuation',
        );
      }
      await this.helper.markProviderContinuationSubmitted({
        continuationId,
        externalId: result.externalId,
        organizationId: context.organizationId,
      });

      return {
        externalId: result.externalId,
        id: result.ingredientId,
        status: result.status,
        video: {
          externalId: result.externalId,
          id: result.ingredientId,
          status: result.status,
        },
      };
    });
  }

  private registerCaptionsExecutor(engine: WorkflowEngine): void {
    const captionsService = this.captionsService;
    const fileQueueService = this.fileQueueService;
    const filesClientService = this.filesClientService;
    const ingredientsService = this.ingredientsService;
    const metadataService = this.metadataService;
    const sharedService = this.sharedService;
    const whisperService = this.whisperService;

    if (
      !captionsService ||
      !fileQueueService ||
      !filesClientService ||
      !ingredientsService ||
      !metadataService ||
      !sharedService ||
      !whisperService
    ) {
      return;
    }

    engine.registerExecutor(
      'effect-captions',
      async (node, inputs, context) => {
        const brandId = this.helper.getRequiredBrandId(node);
        const sourceVideo = this.helper.getVideoResultInput(inputs, 'video');
        const sourceIngredientId = this.helper.extractIngredientId(sourceVideo);

        if (!sourceIngredientId) {
          throw new Error(
            'effect-captions requires a source video ingredient id',
          );
        }

        let sourceVideoUrl = `${this.configService.ingredientsEndpoint}/videos/${sourceIngredientId}`;
        if (this.configService.isAuthorizedMediaDeliveryEnabled) {
          if (!this.authorizedMediaUrls)
            throw new Error('Authorized media issuer is unavailable');
          const urls = await this.authorizedMediaUrls.issueServerPublish(
            context.organizationId,
            [sourceIngredientId],
          );
          const authorizedUrl = urls.get(sourceIngredientId);
          if (!authorizedUrl)
            throw new Error('The source video has no authorized media URL');
          sourceVideoUrl = authorizedUrl;
        }

        const captionContent = await whisperService.generateCaptions(
          sourceIngredientId,
          undefined,
          context.organizationId,
        );

        const captionInput = {
          content: captionContent,
          format: CaptionFormat.SRT,
          ingredientId: sourceIngredientId,
          isDeleted: false,
          language: CaptionLanguage.EN,
          organizationId: context.organizationId,
          userId: context.userId,
        };
        await captionsService.create(captionInput);

        const { ingredientData, metadataData } =
          await sharedService.createMediaDocumentsInternal({
            origin: IngredientOrigin.GENERATED,
            brandId,
            category: IngredientCategory.VIDEO,
            extension: MetadataExtension.MP4,
            organizationId: context.organizationId,
            parentId: sourceIngredientId,
            status: IngredientStatus.PROCESSING,
            userId: context.userId,
          });

        const ingredientId = ingredientData.id.toString();
        const job = await fileQueueService.processVideo({
          ingredientId,
          organizationId: context.organizationId,
          params: {
            captionContent,
            captionStyle: buildCaptionBurnStyleFromConfig(node.config),
            inputPath: sourceVideoUrl,
          },
          room: getUserRoomName(context.userId),
          type: 'add-captions',
          userId: context.userId,
          websocketUrl: `/videos/${ingredientId}`,
        });

        const result = await fileQueueService.waitForJob(job.jobId, 180_000);
        const outputPath = this.helper.getRequiredJobOutputPath(result);
        const uploaded = await filesClientService.uploadToS3(
          ingredientId,
          'videos',
          {
            path: outputPath,
            type: FileInputType.FILE,
          },
        );

        await this.helper.completeOutput(ingredientId, context.organizationId, {
          ...(uploaded.s3Key ? { s3Key: uploaded.s3Key } : {}),
          transformations: [TransformationCategory.CAPTIONED],
        });
        await metadataService.patch(
          metadataData.id,
          new MetadataEntity(uploaded),
        );

        return {
          id: ingredientId,
          status: IngredientStatus.GENERATED,
          videoUrl: this.helper.buildVideoIngredientUrl(ingredientId),
        };
      },
    );
  }

  private registerMusicSourceExecutor(engine: WorkflowEngine): void {
    const musicsService = this.musicsService;

    if (!musicsService) {
      return;
    }

    engine.registerExecutor('musicSource', async (node, inputs, context) => {
      const sourceType =
        (node.config.sourceType as MusicSourceType | undefined) ??
        MusicSourceType.LIBRARY;

      if (sourceType !== MusicSourceType.LIBRARY) {
        const uploadedUrl = this.helper.getOptionalStringInput(
          inputs,
          'uploadUrl',
        );
        const generatedPrompt = this.helper.getOptionalStringInput(
          inputs,
          'generatePrompt',
        );

        return {
          musicUrl: uploadedUrl ?? generatedPrompt ?? null,
          sourceType,
        };
      }

      const brandId = this.helper.getRequiredBrandId(node);
      const music =
        (await musicsService.findOne({
          brandId: brandId,
          organizationId: context.organizationId,
          status: IngredientStatus.GENERATED,
        })) ??
        (await musicsService.findOne({
          organizationId: context.organizationId,
          status: IngredientStatus.GENERATED,
        }));
      const musicId = this.helper.getDocumentId(music);

      if (!music || !musicId) {
        throw new Error(
          'No generated music is available for this organization',
        );
      }

      return {
        musicIngredientId: musicId,
        musicUrl: this.helper.buildMusicIngredientUrl(musicId),
        sourceType,
      };
    });
  }

  private registerSoundOverlayExecutor(engine: WorkflowEngine): void {
    const files = this.filesClientService;
    if (!files) return;
    engine.registerExecutor('soundOverlay', async (node, inputs, context) => {
      const video = await this.helper.requireMediaAsset(
        inputs.get('videoUrl'),
        context.organizationId,
        [IngredientCategory.VIDEO],
      );
      const soundInput = inputs.get('soundUrl');
      const sound = await this.helper.requireMediaAsset(
        this.helper.extractMusicIngredientId(soundInput) ?? soundInput,
        context.organizationId,
        [
          IngredientCategory.MUSIC,
          IngredientCategory.VOICE,
          IngredientCategory.AUDIO,
        ],
      );
      const brandId =
        this.helper.readConfigString(node.config, 'brandId') ?? video.brandId;
      if (brandId !== video.brandId)
        throw new Error('Soundtrack brand must match the source video');
      if (sound.brandId !== video.brandId)
        throw new Error('Soundtrack brand must match the source video');
      const mixMode = node.config.mixMode ?? 'replace';
      if (
        mixMode !== 'replace' &&
        mixMode !== 'mix' &&
        mixMode !== 'background'
      ) {
        throw new Error('Soundtrack mode must be replace, mix, or background');
      }
      const pending = await this.helper.createWorkflowOutputIngredient({
        brandId,
        category: IngredientCategory.VIDEO,
        extension: MetadataExtension.MP4,
        organizationId: context.organizationId,
        userId: context.userId,
        parentIngredientId: video.id,
        references: [video.id, sound.id],
      });
      try {
        const [videoUrl, audioUrl] = await Promise.all([
          this.processingMediaUrl(context.organizationId, video),
          this.processingMediaUrl(context.organizationId, sound),
        ]);
        const result = await files.audioOverlay({
          videoUrl,
          audioUrl,
          mixMode,
          audioVolume: this.helper.getOptionalNumberConfig(
            node.config,
            'audioVolume',
            100,
          ),
          videoVolume: this.helper.getOptionalNumberConfig(
            node.config,
            'videoVolume',
            mixMode === 'replace' ? 0 : 100,
          ),
          fadeIn: this.helper.getOptionalNumberConfig(node.config, 'fadeIn', 0),
          fadeOut: this.helper.getOptionalNumberConfig(
            node.config,
            'fadeOut',
            0,
          ),
          outputKey: `${pending.ingredientId}.mp4`,
        });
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
    });
  }

  private registerVideoQaExecutor(engine: WorkflowEngine): void {
    const filesClientService = this.filesClientService;

    if (!filesClientService) {
      return;
    }
    const continuityResolver = this.continuityResolver;

    const executor = createVideoQaExecutor(
      async (params) =>
        filesClientService.inspectVideoQa({
          blackDurationSeconds: params.blackDurationSeconds,
          freezeDurationSeconds: params.freezeDurationSeconds,
          isContactSheetEnabled: params.isContactSheetEnabled,
          videoUrl: params.videoUrl,
        }),
      continuityResolver
        ? async (params) => {
            const characterReferenceUrls =
              await this.resolveContinuityReferenceUrls(
                params.characterReferenceUrls,
                params.organizationId,
              );
            const productReferenceUrls =
              await this.resolveContinuityReferenceUrls(
                params.productReferenceUrls,
                params.organizationId,
              );
            if (
              characterReferenceUrls.length === 0 &&
              productReferenceUrls.length === 0
            ) {
              return { skipReason: 'canonical_references_unavailable' };
            }
            return continuityResolver.resolve({
              ...params,
              characterReferenceUrls,
              productReferenceUrls,
            });
          }
        : undefined,
    );

    engine.registerExecutor(
      'videoQa',
      this.helper.wrapEngineExecutor(executor),
    );
  }

  /**
   * Continuity QA compares pixels, so ingredient ids must become reachable
   * image URLs. Already-absolute URLs pass through; unresolvable ids are
   * dropped so the executor can skip with canonical_references_unavailable
   * instead of inventing a pass.
   */
  private async resolveContinuityReferenceUrls(
    values: readonly string[],
    organizationId: string,
  ): Promise<string[]> {
    const filesClientService = this.filesClientService;
    const resolved: string[] = [];

    for (const value of values) {
      const trimmed = value.trim();
      if (trimmed.length === 0) {
        continue;
      }
      if (HTTP_PROTOCOL_PREFIX_PATTERN.test(trimmed)) {
        resolved.push(trimmed);
        continue;
      }
      try {
        const asset = await this.helper.requireMediaAsset(
          trimmed,
          organizationId,
          [IngredientCategory.IMAGE, IngredientCategory.AVATAR],
        );
        if (!filesClientService) {
          resolved.push(
            this.helper.buildMediaIngredientUrl(asset.id, asset.category),
          );
          continue;
        }
        resolved.push(await this.processingMediaUrl(organizationId, asset));
      } catch {
        // Omit the ref; empty results skip rather than fake consistent.
      }
    }

    return resolved;
  }

  /** Lays the brand title and signature over one image as a cover. */
  private registerBrandCoverExecutor(engine: WorkflowEngine): void {
    const filesClientService = this.filesClientService;
    const brandCoverStyleService = this.brandCoverStyleService;
    if (!filesClientService || !brandCoverStyleService) {
      return;
    }

    engine.registerExecutor('brandCover', async (node, inputs, context) => {
      const brandId = this.helper.getRequiredBrandId(node);
      const isVideo = inputs.has('video');
      const source = inputs.get(isVideo ? 'video' : 'image');
      const ingredientId = this.helper.extractIngredientId(source);
      if (!ingredientId) {
        throw new Error(
          'brandCover requires a source image or video ingredient',
        );
      }

      const asset = await this.helper.requireMediaAsset(
        ingredientId,
        context.organizationId,
        [isVideo ? IngredientCategory.VIDEO : IngredientCategory.IMAGE],
      );
      const mediaUrl = this.configService.isAuthorizedMediaDeliveryEnabled
        ? await this.processingMediaUrl(context.organizationId, asset)
        : await filesClientService.getPresignedDownloadUrl(
            asset.id,
            isVideo ? 'videos' : 'images',
          );

      const variant = this.helper.readConfigString(node.config, 'variant');
      const configuredPlacement = this.helper.readConfigString(
        node.config,
        'placement',
      );
      const placement: CoverTitlePlacement | undefined =
        configuredPlacement === 'top-left' || configuredPlacement === 'bottom'
          ? configuredPlacement
          : undefined;
      const title =
        this.helper.getOptionalStringInput(inputs, 'title') ??
        this.helper.readConfigString(node.config, 'title');
      const coverStyle = await brandCoverStyleService.resolveCoverStyle(
        brandId,
        context.organizationId,
        variant === 'light' || variant === 'live' ? variant : 'default',
      );
      const styled = {
        ...coverStyle,
        title: {
          ...coverStyle?.title,
          ...(placement ? { placement } : {}),
        },
      };

      const result = await filesClientService.generateThumbnail(
        mediaUrl,
        ingredientId,
        isVideo
          ? this.helper.getOptionalNumberConfig(
              node.config,
              'timestampSeconds',
              1,
            )
          : 0,
        this.helper.getOptionalNumberConfig(node.config, 'width', 1280),
        title,
        true,
        styled,
      );

      return {
        id: ingredientId,
        image: result.thumbnailUrl,
        status: 'generated',
      };
    });
  }

  private registerVideoFrameExtractExecutor(engine: WorkflowEngine): void {
    const filesClientService = this.filesClientService;
    if (!filesClientService) {
      return;
    }

    engine.registerExecutor(
      'videoFrameExtract',
      async (_node, inputs, context) => {
        const source = inputs.get('video');
        const videoUrl = this.helper.extractMediaUrl(source);
        const ingredientId = this.helper.extractIngredientId(source);
        if (!videoUrl || !ingredientId) {
          throw new Error(
            'videoFrameExtract requires a source video ingredient URL',
          );
        }

        const providerVideoUrl = this.configService
          .isAuthorizedMediaDeliveryEnabled
          ? await this.processingMediaUrl(
              context.organizationId,
              await this.helper.requireMediaAsset(
                ingredientId,
                context.organizationId,
                [IngredientCategory.VIDEO],
              ),
            )
          : await filesClientService.getPresignedDownloadUrl(
              ingredientId,
              'videos',
            );

        const metadata =
          await filesClientService.extractMetadataFromUrl(providerVideoUrl);
        if (
          typeof metadata.duration !== 'number' ||
          !Number.isFinite(metadata.duration) ||
          metadata.duration <= 0
        ) {
          throw new Error(
            'videoFrameExtract requires a source video with a readable duration',
          );
        }
        const selectionMode = this.helper.readConfigString(
          _node.config,
          'selectionMode',
        );
        const requestedTimestamp = this.helper.getOptionalNumberConfig(
          _node.config,
          'timestampSeconds',
          0,
        );
        const timestamp =
          selectionMode === 'last'
            ? Math.max(0, metadata.duration - 0.05)
            : requestedTimestamp;
        const frameUrl = await filesClientService.generateThumbnail(
          providerVideoUrl,
          ingredientId,
          timestamp,
        );

        return {
          image: frameUrl,
          last_frame: frameUrl,
          sourceVideo: videoUrl,
        };
      },
    );
  }

  /**
   * `effect-split-screen` stacks two videos into one frame (first on top or
   * left); `effect-text-overlay` sets one label on one video. Each stores the
   * result as a new Library video, so the next node reads it like a clip.
   */
  private registerVideoEffectExecutors(engine: WorkflowEngine): void {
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

  private registerVideoStitchExecutor(engine: WorkflowEngine): void {
    const videoStitchService = this.videoStitchService;
    if (!videoStitchService) {
      return;
    }

    const executor = createVideoStitchExecutor(async (params) => {
      const brandId = await this.helper.resolveBrandIdFromInputOrFail(
        params.brandId,
        params.videoUrls[0],
        'videoStitch',
        params.organizationId,
      );
      const request = toWorkflowStitchRequest(
        params,
        brandId,
        params.videoUrls.map((videoUrl) =>
          this.helper.requireMediaAssetId(videoUrl),
        ),
      );

      // A node rerun inside the same run reuses the output. `retry` requeues
      // a failed one and re-enqueues a processing one whose job was lost.
      let handle = await videoStitchService.stitch(request);
      if (handle.isExisting && handle.state !== 'generated') {
        handle = await videoStitchService.retry(request, handle);
      }
      const outcome = await videoStitchService.waitForCompletion(handle);
      if (outcome.state !== 'generated') {
        throw new Error(outcome.error ?? 'Video stitch did not complete');
      }

      return {
        jobId: handle.jobId,
        outputId: handle.outputId,
        outputVideoUrl: this.helper.buildVideoIngredientUrl(handle.outputId),
      };
    });

    engine.registerExecutor(
      executor.nodeType,
      this.helper.wrapEngineExecutor(executor),
    );
  }
}
