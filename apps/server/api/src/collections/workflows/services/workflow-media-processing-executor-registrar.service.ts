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
import { renderGridCells } from '@api/collections/workflows/utils/grid-image-render.util';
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
import type {
  CoverTitlePlacement,
  UploadSource,
} from '@genfeedai/contracts/interfaces';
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

const LIBRARY_IMAGE_ID_PATTERN = /^[a-zA-Z0-9_-]+$/;
const HTTP_PROTOCOL_PREFIX_PATTERN = /^https?:\/\//i;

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
      ...(params.easeToHold
        ? { easeToHold: true, isMuteVideoAudio: true }
        : {}),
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
    this.registerGridSplitExecutor(engine);
    this.registerAvatarVideoExecutor(engine);
    this.registerBrandCoverExecutor(engine);
    this.registerCaptionsExecutor(engine);
    this.registerMusicSourceExecutor(engine);
    this.registerSoundOverlayExecutor(engine);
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

      return this.saveWorkflowImage(
        files,
        context,
        source,
        {
          contentType: 'image/png',
          data: rendered.data,
          type: FileInputType.BUFFER,
        },
        MetadataExtension.PNG,
        rendered,
      );
    });
  }

  private registerGridSplitExecutor(engine: WorkflowEngine): void {
    const files = this.filesClientService;
    if (!files) return;
    engine.registerExecutor('imageGridSplit', async (node, inputs, context) => {
      const source = await this.helper.requireMediaAsset(
        inputs.get('image') ?? node.config.image,
        context.organizationId,
        [IngredientCategory.IMAGE, IngredientCategory.AVATAR],
      );
      if (node.config.brandId && node.config.brandId !== source.brandId)
        throw new Error('Grid brand must match the source image');
      const bytes = await readStreamCapped(
        await files.getFileFromS3(source.storageKey, source.storageType),
        ANNOTATION_SOURCE_MAX_BYTES,
      );
      const images: string[] = [];
      for await (const cell of renderGridCells(files, bytes, node.config)) {
        const saved = await this.saveWorkflowImage(
          files,
          context,
          source,
          {
            contentType: cell.contentType,
            data: cell.output.data,
            type: FileInputType.BUFFER,
          },
          cell.extension,
          cell.output,
        );
        images.push(saved.image);
      }
      return {
        images,
        ...Object.fromEntries(images.map((url, i) => [`frame${i + 1}`, url])),
      };
    });
  }

  private async saveWorkflowImage(
    files: FilesClientService,
    context: { organizationId: string; userId: string },
    source: { id: string; brandId: string },
    upload: UploadSource,
    extension: MetadataExtension,
    dimensions?: { height: number; width: number },
  ) {
    const brandId = source.brandId;
    const pending = await this.helper.createWorkflowOutputIngredient({
      brandId,
      category: IngredientCategory.IMAGE,
      extension,
      organizationId: context.organizationId,
      parentIngredientId: source.id,
      references: [source.id],
      userId: context.userId,
    });
    try {
      const uploaded = await files.uploadToS3(
        pending.ingredientId,
        'images',
        upload,
      );
      if (typeof uploaded.s3Key !== 'string' || !uploaded.s3Key) {
        throw new Error('Workflow image upload returned no object key');
      }
      await this.helper.patchMetadata(
        pending.metadataId,
        new MetadataEntity({
          height: dimensions?.height ?? uploaded.height,
          publicUrl: uploaded.publicUrl,
          s3Key: uploaded.s3Key,
          width: dimensions?.width ?? uploaded.width,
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
      const photo = this.helper.getOptionalStringInput(inputs, 'photoUrl');
      const photoUrl =
        photo && LIBRARY_IMAGE_ID_PATTERN.test(photo)
          ? await resolveIngredientProcessingUrl(
              {
                authorizedMediaUrls: this.authorizedMediaUrls,
                configService: this.configService,
              },
              context.organizationId,
              photo,
              'images',
            )
          : photo;
      // Speech nodes emit a Library URL. Resolve the saved narration in the
      // caller's organization so billing and HeyGen use the same audio.
      const audioUrl = this.helper.getOptionalStringInput(inputs, 'audioUrl');
      const audioId = audioUrl && this.helper.extractIngredientId(audioUrl);
      const narration =
        audioId && this.helper.buildMusicIngredientUrl(audioId) === audioUrl
          ? { audioIngredientId: audioId }
          : { audioUrl };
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
            ...narration,
            clonedVoiceId: this.helper.getOptionalStringInput(
              inputs,
              'clonedVoiceId',
            ),
            model:
              this.helper.getOptionalStringInput(inputs, 'model') ??
              this.helper.readConfigString(node.config, 'model'),
            photoUrl,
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
        const video = inputs.get('video');
        const videoUrl = this.helper.extractMediaUrl(video);
        if (!videoUrl) {
          throw new Error(
            'videoFrameExtract requires a source video ingredient URL',
          );
        }
        const source = await this.helper.requireMediaAsset(
          video,
          context.organizationId,
          [IngredientCategory.VIDEO],
        );

        const providerVideoUrl = this.configService
          .isAuthorizedMediaDeliveryEnabled
          ? await this.processingMediaUrl(context.organizationId, source)
          : await filesClientService.getPresignedDownloadUrl(
              source.id,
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
        // `isCover` keeps the still off the video's own thumbnail key.
        const still = await filesClientService.generateThumbnail(
          providerVideoUrl,
          source.id,
          timestamp,
          metadata.width,
          undefined,
          true,
        );
        // Providers refuse thumbnail URLs, so the frame becomes a Library image.
        const { image } = await this.saveWorkflowImage(
          filesClientService,
          context,
          source,
          { type: FileInputType.URL, url: still.thumbnailUrl },
          MetadataExtension.JPG,
        );

        return { image, last_frame: image, sourceVideo: videoUrl };
      },
    );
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
