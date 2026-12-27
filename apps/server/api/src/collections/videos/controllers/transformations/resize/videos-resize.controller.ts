import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { IngredientsService } from '@api/collections/ingredients/services/ingredients.service';
import { settleSharedIngredientGeneration } from '@api/collections/ingredients/utils/ingredient-status-transition.util';
import { MetadataEntity } from '@api/collections/metadata/entities/metadata.entity';
import { MetadataService } from '@api/collections/metadata/services/metadata.service';
import { toStoredMediaMetadata } from '@api/collections/metadata/utils/stored-media-metadata.util';
import { ResizeVideoBodyDto } from '@api/collections/videos/dto/resize-video-body.dto';
import { VideosService } from '@api/collections/videos/services/videos.service';
import { requireVideoOutputPath } from '@api/collections/videos/utils/video-processing-result.util';
import { OrganizationModule } from '@api/common/organization-modules/organization-module.decorator';
import { LogMethod } from '@api/helpers/decorators/log/log-method.decorator';
import { AssignedBrandsOnly } from '@api/helpers/decorators/scopes/assigned-brands-only.decorator';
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
  AssetScope,
  FileInputType,
  IngredientCategory,
  IngredientOrigin,
  IngredientRelationKind,
  IngredientStatus,
  MetadataExtension,
  TransformationCategory,
  WebSocketEventStatus,
  WebSocketEventType,
} from '@genfeedai/contracts';
import { IngredientSerializer } from '@genfeedai/serializers';
import { ConfigService } from '@libs/config/config.service';
import { LoggerService } from '@libs/logger/logger.service';
import { CallerUtil } from '@libs/utils/caller/caller.util';
import { getUserRoomName } from '@libs/websockets/room-name.util';
import { Body, Controller, Param, Post, Req } from '@nestjs/common';
import type { Request } from 'express';

@AutoSwagger()
@AssignedBrandsOnly('content')
@Controller('videos')
@OrganizationModule('playground')
export class VideosResizeController {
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

  @Post(':videoId/resize')
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  @RequiredScopes(ApiKeyScope.VIDEOS_CREATE)
  async resizeVideo(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Param('videoId') videoId: string,
    @Body() resizeVideoDto: ResizeVideoBodyDto,
  ) {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;

    const video = await this.videosService.findOne(
      scopedWhere(user.organizationId, {
        id: videoId,
        ...brandRestrictionWhere(user),
      }),
    );

    if (!video) {
      return returnNotFound(this.constructorName, videoId);
    }

    const { ingredientData, metadataData } =
      await this.sharedService.createMediaDocuments(user, {
        origin: IngredientOrigin.GENERATED,
        brandId: video.brandId ?? user.brandId,
        category: IngredientCategory.VIDEO,
        extension: MetadataExtension.MP4,
        organizationId: user.organizationId,
        parentId: videoId,
        relationKind: IngredientRelationKind.DERIVATIVE,
        scope: AssetScope.USER,
        status: IngredientStatus.PROCESSING,
      });

    this.fileQueueService
      .processVideo({
        ingredientId: ingredientData.id.toString(),
        organizationId: user.organizationId,
        params: {
          height: resizeVideoDto.height,
          inputPath: await this.processingVideoUrl(
            user.organizationId.toString(),
            videoId,
          ),
          width: resizeVideoDto.width,
        },
        room: getUserRoomName(user.id),
        type: 'resize',
        userId: user.userId ?? user.id,
        websocketUrl: `/videos/${ingredientData.id}`,
      })
      .then(async (job) => {
        const result = await this.fileQueueService.waitForJob(job.jobId, 60000);
        const output = requireVideoOutputPath(result.outputPath);
        const ingredientId = String(ingredientData.id);

        return this.filesClientService
          .uploadToS3(ingredientId, `videos`, {
            discardAfterUpload: true,
            path: output,
            type: FileInputType.FILE,
          })
          .then(async (res) => {
            const isSettled = await settleSharedIngredientGeneration(
              this.ingredientsService,
              {
                data: {
                  ...(res.s3Key ? { s3Key: res.s3Key } : {}),
                  transformations: [TransformationCategory.RESIZED],
                },
                id: ingredientId,
                organizationId: user.organizationId,
                to: IngredientStatus.GENERATED,
              },
            );

            if (isSettled) {
              await this.metadataService.patch(
                metadataData.id,
                new MetadataEntity(toStoredMediaMetadata(res)),
              );

              await this.websocketService.publishVideoComplete(
                WebSocketPaths.video(ingredientId),
                {
                  eventType: WebSocketEventType.VIDEO_RESIZED,
                  id: ingredientId,
                  status: WebSocketEventStatus.COMPLETED,
                  transformation: TransformationCategory.RESIZED,
                },
                user.id,
                getUserRoomName(user.id),
              );
            }

            return res;
          });
      })
      .catch((error: unknown) => {
        this.loggerService.error(`${url} failed`, error);
      });

    return serializeSingle(request, IngredientSerializer, ingredientData);
  }

  @Post(':videoId/portrait')
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  @RequiredScopes(ApiKeyScope.VIDEOS_CREATE)
  async resizeToPortrait(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Param('videoId') videoId: string,
  ) {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;

    const video = await this.videosService.findOne(
      scopedWhere(user.organizationId, {
        id: videoId,
        ...brandRestrictionWhere(user),
      }),
    );

    if (!video) {
      return returnNotFound(this.constructorName, videoId);
    }

    const { metadataData, ingredientData } =
      await this.sharedService.createMediaDocuments(user, {
        origin: IngredientOrigin.GENERATED,
        brandId: user.brandId,
        category: IngredientCategory.VIDEO,
        extension: MetadataExtension.MP4,
        organizationId: user.organizationId,
        parentId: videoId,
        relationKind: IngredientRelationKind.DERIVATIVE,
        status: IngredientStatus.PROCESSING,
      });

    this.fileQueueService
      .processVideo({
        ingredientId: ingredientData.id.toString(),
        organizationId: user.organizationId,
        params: {
          height: 1920,
          inputPath: await this.processingVideoUrl(
            user.organizationId.toString(),
            videoId,
          ),
          width: 1080,
        },
        room: getUserRoomName(user.id),
        type: 'convert-to-portrait',
        userId: user.userId ?? user.id,
        websocketUrl: `/videos/${ingredientData.id}`,
      })
      .then(async (job) => {
        const result = await this.fileQueueService.waitForJob(job.jobId, 60000);
        const output = requireVideoOutputPath(result.outputPath);
        const meta = await this.filesClientService.uploadToS3(
          ingredientData.id,
          `videos`,
          { discardAfterUpload: true, path: output, type: FileInputType.FILE },
        );

        await this.metadataService.patch(
          metadataData.id,
          new MetadataEntity(toStoredMediaMetadata(meta)),
        );
        const isSettled = await settleSharedIngredientGeneration(
          this.ingredientsService,
          {
            data: {
              ...(meta.s3Key ? { s3Key: meta.s3Key } : {}),
              transformations: [TransformationCategory.RESIZED],
            },
            id: ingredientData.id,
            organizationId: user.organizationId,
            to: IngredientStatus.GENERATED,
          },
        );

        if (isSettled) {
          const websocketUrl = WebSocketPaths.video(ingredientData.id);
          await this.websocketService.publishVideoComplete(
            websocketUrl,
            {
              eventType: WebSocketEventType.VIDEO_RESIZED,
              id: ingredientData.id,
              status: WebSocketEventStatus.COMPLETED,
              transformation: TransformationCategory.RESIZED,
            },
            user.id,
            getUserRoomName(user.id),
          );
        }
      })
      .catch((error: unknown) => {
        this.loggerService.error(`${url} failed`, error);
      });

    return serializeSingle(request, IngredientSerializer, ingredientData);
  }
}
