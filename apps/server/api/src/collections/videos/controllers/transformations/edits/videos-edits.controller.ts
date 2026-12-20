import fs from 'node:fs';
import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { IngredientsService } from '@api/collections/ingredients/services/ingredients.service';
import { settleSharedIngredientGeneration } from '@api/collections/ingredients/utils/ingredient-status-transition.util';
import { MetadataService } from '@api/collections/metadata/services/metadata.service';
import { TextOverlayBodyDto } from '@api/collections/videos/dto/text-overlay-body.dto';
import { TrimVideoBodyDto } from '@api/collections/videos/dto/trim-video-body.dto';
import { VideosService } from '@api/collections/videos/services/videos.service';
import { requireVideoOutputPath } from '@api/collections/videos/utils/video-processing-result.util';
import { OrganizationModule } from '@api/common/organization-modules/organization-module.decorator';
import { LogMethod } from '@api/helpers/decorators/log/log-method.decorator';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { AutoSwagger } from '@api/helpers/decorators/swagger/auto-swagger.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import { brandRestrictionWhere } from '@api/helpers/utils/auth/api-key-brand-restriction.util';
import {
  returnNotFound,
  serializeSingle,
} from '@api/helpers/utils/response/response.util';
import { WebSocketPaths } from '@api/helpers/utils/websocket/websocket.util';
import { FilesClientService } from '@api/services/files-microservice/client/files-client.service';
import { FileQueueService } from '@api/services/files-microservice/queue/file-queue.service';
import { AuthorizedMediaUrlService } from '@api/services/media-urls/authorized-media-url.service';
import { NotificationsPublisherService } from '@api/services/notifications/publisher/notifications-publisher.service';
import { SharedService } from '@api/shared/services/shared/shared.service';
import { scopedWhere } from '@api/tenancy/scoped-where';
import {
  ApiKeyScope,
  FileInputType,
  FONT_FAMILY_METADATA,
  IngredientCategory,
  IngredientOrigin,
  IngredientRelationKind,
  IngredientStatus,
  MetadataExtension,
  resolveFontFamily,
  WebSocketEventStatus,
  WebSocketEventType,
} from '@genfeedai/contracts';
import { IngredientSerializer } from '@genfeedai/serializers';
import { ConfigService } from '@libs/config/config.service';
import { LoggerService } from '@libs/logger/logger.service';
import { CallerUtil } from '@libs/utils/caller/caller.util';
import { getUserRoomName } from '@libs/websockets/room-name.util';
import {
  Body,
  Controller,
  HttpException,
  HttpStatus,
  Param,
  Post,
  Req,
} from '@nestjs/common';
import type { Request } from 'express';

@AutoSwagger()
@Controller('videos')
@OrganizationModule('playground')
export class VideosEditsController {
  private readonly constructorName = String(this.constructor.name);

  constructor(
    private readonly configService: ConfigService,
    private readonly fileQueueService: FileQueueService,
    private readonly filesClientService: FilesClientService,
    private readonly ingredientsService: IngredientsService,
    private readonly loggerService: LoggerService,
    private readonly metadataService: MetadataService,
    private readonly sharedService: SharedService,
    private readonly videosService: VideosService,
    private readonly websocketService: NotificationsPublisherService,
    private readonly authorizedMediaUrls: AuthorizedMediaUrlService,
  ) {}

  /** Marks an edited video generated and announces it, unless it was stopped first (#9735). */
  private async settleEditedVideo(
    user: User,
    ingredientId: string,
    s3Key: string | undefined,
    eventType: WebSocketEventType,
  ): Promise<void> {
    const isSettled = await settleSharedIngredientGeneration(
      this.ingredientsService,
      {
        data: s3Key ? { s3Key } : {},
        id: ingredientId,
        organizationId: user.organizationId,
        to: IngredientStatus.GENERATED,
      },
    );
    if (!isSettled) return;
    await this.websocketService.publishVideoComplete(
      WebSocketPaths.video(ingredientId),
      { eventType, id: ingredientId, status: WebSocketEventStatus.COMPLETED },
      user.id,
      getUserRoomName(user.id),
    );
  }

  private async processingVideoUrl(
    organizationId: string,
    videoId: string,
  ): Promise<string> {
    if (!this.configService.isAuthorizedMediaDeliveryEnabled) {
      return `${this.configService.ingredientsEndpoint}/videos/${videoId}`;
    }
    const urls = await this.authorizedMediaUrls.issueServerPublish(
      organizationId,
      [videoId],
    );
    const url = urls.get(videoId);
    if (!url) throw new Error('The source video has no authorized media URL');
    return url;
  }

  @Post(':videoId/trim')
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  @RequiredScopes(ApiKeyScope.VIDEOS_CREATE)
  async trimVideo(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Param('videoId') videoId: string,
    @Body() trimParams: TrimVideoBodyDto,
  ) {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;

    const video = await this.videosService.findOne(
      scopedWhere(user.organizationId, {
        id: videoId,
        userId: user.userId ?? user.id,
        ...brandRestrictionWhere(user),
      }),
    );

    if (!video) {
      return returnNotFound(this.constructorName, videoId);
    }

    const duration = trimParams.endTime - trimParams.startTime;
    if (duration < 2 || duration > 15) {
      throw new HttpException(
        'Trim duration must be between 2 and 15 seconds',
        HttpStatus.BAD_REQUEST,
      );
    }

    if (trimParams.startTime < 0) {
      throw new HttpException(
        'Start time must be non-negative',
        HttpStatus.BAD_REQUEST,
      );
    }

    try {
      // Resolved before the output row exists: a source that cannot be read must
      // not leave a PROCESSING child in the version history.
      const videoUrl = await this.processingVideoUrl(
        user.organizationId.toString(),
        videoId,
      );

      const { metadataData, ingredientData } =
        await this.sharedService.createMediaDocuments(user, {
          origin: IngredientOrigin.GENERATED,
          brandId: video.brandId,
          category: IngredientCategory.VIDEO,
          extension: MetadataExtension.MP4,
          organizationId: video.organizationId ?? undefined,
          parentId: videoId,
          relationKind: IngredientRelationKind.TRANSFORMATION,
          status: IngredientStatus.PROCESSING,
        });

      this.fileQueueService
        .processVideo({
          ingredientId: ingredientData.id.toString(),
          organizationId: user.organizationId,
          params: {
            endTime: trimParams.endTime,
            inputPath: videoUrl,
            startTime: trimParams.startTime,
          },
          room: getUserRoomName(user.id),
          type: 'trim-video',
          userId: user.userId ?? user.id,
          websocketUrl: `/videos/${ingredientData.id}`,
        })
        .then(async (job) => {
          const result = await this.fileQueueService.waitForJob(
            job.jobId,
            60000,
          );
          const output = requireVideoOutputPath(result.outputPath);
          const meta = await this.filesClientService.uploadToS3(
            ingredientData.id,
            `videos`,
            {
              path: output,
              type: FileInputType.FILE,
            },
          );

          await this.metadataService.patch(metadataData.id, {
            duration: meta.duration,
            height: meta.height,
            size: meta.size,
            width: meta.width,
          });

          await this.settleEditedVideo(
            user,
            ingredientData.id,
            meta.s3Key,
            WebSocketEventType.VIDEO_TRIMMED,
          );

          try {
            fs.unlinkSync(output);
          } catch (error: unknown) {
            this.loggerService.warn(
              `Failed to cleanup temp file: ${output}`,
              error,
            );
          }
        })
        .catch(async (error: unknown) => {
          this.loggerService.error(`${url} trimVideo failed`, error);

          const websocketUrl = WebSocketPaths.video(ingredientData.id);
          await this.websocketService.publishMediaFailed(
            websocketUrl,
            'Failed to trim video',
            user.id,
            getUserRoomName(user.id),
          );
        });

      return serializeSingle(request, IngredientSerializer, ingredientData);
    } catch (error: unknown) {
      this.loggerService.error(`${url} failed`, error);
      throw error;
    }
  }

  @Post(':videoId/text-overlay')
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  @RequiredScopes(ApiKeyScope.VIDEOS_CREATE)
  async addTextOverlay(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Param('videoId') videoId: string,
    @Body() createVideoDto: TextOverlayBodyDto,
  ) {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;

    const video = await this.videosService.findOne(
      scopedWhere(user.organizationId, {
        id: videoId,
        userId: user.userId ?? user.id,
        ...brandRestrictionWhere(user),
      }),
      [{ path: 'prompt', select: ['fontFamily'] }],
    );

    if (!video) {
      return returnNotFound(this.constructorName, videoId);
    }

    if (!createVideoDto.text) {
      throw new HttpException(
        {
          detail: 'Text is required for overlay',
          title: 'Text validation failed',
        },
        HttpStatus.BAD_REQUEST,
      );
    }

    const originalMetadata = await this.metadataService.findOneSelect(
      { ingredients: { some: { id: videoId } } },
      { height: true, width: true },
    );

    if (!originalMetadata) {
      throw new HttpException(
        {
          detail: 'Unable to find video metadata',
          title: 'Metadata not found',
        },
        HttpStatus.NOT_FOUND,
      );
    }

    try {
      // Resolved before the output row exists: a source that cannot be read must
      // not leave a PROCESSING child in the version history.
      const videoUrl = await this.processingVideoUrl(
        user.organizationId.toString(),
        videoId,
      );

      const { metadataData, ingredientData } =
        await this.sharedService.createMediaDocuments(user, {
          origin: IngredientOrigin.GENERATED,
          brandId: video.brandId,
          category: IngredientCategory.VIDEO,
          extension: MetadataExtension.MP4,
          height: originalMetadata.height,
          organizationId: video.organizationId ?? undefined,
          parentId: videoId,
          relationKind: IngredientRelationKind.TRANSFORMATION,
          status: IngredientStatus.PROCESSING,
          width: originalMetadata.width,
        });

      // An explicit choice wins; otherwise the overlay uses the font picked in
      // the prompt bar when the video was generated.
      const promptFont = (
        video as { prompt?: { fontFamily?: string | null } | null }
      ).prompt?.fontFamily;
      const overlayFont =
        resolveFontFamily(createVideoDto.fontFamily) ??
        resolveFontFamily(promptFont);

      this.fileQueueService
        .processVideo({
          ingredientId: ingredientData.id.toString(),
          organizationId: user.organizationId,
          params: {
            ...(overlayFont
              ? { fontFamily: FONT_FAMILY_METADATA[overlayFont].key }
              : {}),
            height: originalMetadata.height,
            inputPath: videoUrl,
            position: createVideoDto.position || 'top',
            text: createVideoDto.text,
            width: originalMetadata.width,
          },
          room: getUserRoomName(user.id),
          type: 'add-text-overlay',
          userId: user.userId ?? user.id,
          websocketUrl: `/videos/${ingredientData.id}`,
        })
        .then(async (job) => {
          const result = await this.fileQueueService.waitForJob(
            job.jobId,
            60000,
          );
          const output = requireVideoOutputPath(result.outputPath);
          const meta = await this.filesClientService.uploadToS3(
            ingredientData.id,
            `videos`,
            { path: output, type: FileInputType.FILE },
          );

          await this.metadataService.patch(metadataData.id, {
            duration: meta.duration,
            height: meta.height,
            label: `Text Overlay: ${createVideoDto.text}`,
            size: meta.size,
            width: meta.width,
          });

          await this.settleEditedVideo(
            user,
            ingredientData.id,
            meta.s3Key,
            WebSocketEventType.VIDEO_REVERSED,
          );

          try {
            fs.unlinkSync(output);
          } catch (error: unknown) {
            this.loggerService.warn(
              `Failed to cleanup temp file: ${output}`,
              error,
            );
          }
        })
        .catch((error: unknown) => {
          this.loggerService.error(`${url} addTextOverlay failed`, error);
        });

      return serializeSingle(request, IngredientSerializer, ingredientData);
    } catch (error: unknown) {
      this.loggerService.error(`${url} failed`, error);
      throw error;
    }
  }
}
