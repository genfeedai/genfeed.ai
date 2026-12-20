import fs from 'node:fs';
import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { CaptionsService } from '@api/collections/captions/services/captions.service';
import { IngredientsService } from '@api/collections/ingredients/services/ingredients.service';
import { settleSharedIngredientGeneration } from '@api/collections/ingredients/utils/ingredient-status-transition.util';
import { libraryCacheIdentity } from '@api/collections/ingredients/utils/library-brand-scope.util';
import { MetadataEntity } from '@api/collections/metadata/entities/metadata.entity';
import { MetadataService } from '@api/collections/metadata/services/metadata.service';
import { toStoredMediaMetadata } from '@api/collections/metadata/utils/stored-media-metadata.util';
import { CreateVideoWithCaptionsDto } from '@api/collections/videos/dto/create-video.dto';
import { VideosService } from '@api/collections/videos/services/videos.service';
import { requireVideoOutputPath } from '@api/collections/videos/utils/video-processing-result.util';
import { Cache } from '@api/helpers/decorators/cache/cache.decorator';
import { LogMethod } from '@api/helpers/decorators/log/log-method.decorator';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { AutoSwagger } from '@api/helpers/decorators/swagger/auto-swagger.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import { BaseQueryDto } from '@api/helpers/dto/base-query.dto';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { TenantReadPolicy } from '@api/helpers/interceptors/tenant-context/tenant-read-policy.decorator';
import { resolveTenantReadScope } from '@api/helpers/interceptors/tenant-context/tenant-read-scope.context';
import { brandRestrictionWhere } from '@api/helpers/utils/auth/api-key-brand-restriction.util';
import { CollectionFilterUtil } from '@api/helpers/utils/collection-filter/collection-filter.util';
import { customLabels } from '@api/helpers/utils/pagination.util';
import { QueryDefaultsUtil } from '@api/helpers/utils/query-defaults/query-defaults.util';
import {
  returnNotFound,
  serializeCollection,
  serializeSingle,
} from '@api/helpers/utils/response/response.util';
import { isEntityId } from '@api/helpers/validation/entity-id.validator';
import { FilesClientService } from '@api/services/files-microservice/client/files-client.service';
import { FileQueueService } from '@api/services/files-microservice/queue/file-queue.service';
import { AuthorizedMediaUrlService } from '@api/services/media-urls/authorized-media-url.service';
import { NotificationsPublisherService } from '@api/services/notifications/publisher/notifications-publisher.service';
import { SharedService } from '@api/shared/services/shared/shared.service';
import { generateLabel } from '@api/shared/utils/label/label.util';
import { scopedWhere } from '@api/tenancy/scoped-where';
import {
  ApiKeyScope,
  AssetScope,
  FileInputType,
  IngredientCategory,
  IngredientOrigin,
  IngredientStatus,
  MetadataExtension,
  TransformationCategory,
  WebSocketEventStatus,
  WebSocketEventType,
} from '@genfeedai/contracts';
import type { JsonApiCollectionResponse } from '@genfeedai/contracts/interfaces';
import type { Caption } from '@genfeedai/prisma';
import {
  CaptionSerializer,
  IngredientSerializer,
} from '@genfeedai/serializers';
import { ConfigService } from '@libs/config/config.service';
import { LoggerService } from '@libs/logger/logger.service';
import { getUserRoomName } from '@libs/websockets/room-name.util';
import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';

/**
 * VideosCaption Controller
 * Handles all caption-related operations for videos
 * - Get video captions
 * - Add captions to video
 */

@AutoSwagger()
@Controller('videos')
@UseGuards(RolesGuard)
export class VideosCaptionsController {
  private readonly constructorName: string = String(this.constructor.name);

  constructor(
    private readonly configService: ConfigService,

    private readonly filesClientService: FilesClientService,
    private readonly captionsService: CaptionsService,
    private readonly fileQueueService: FileQueueService,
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

  @TenantReadPolicy('selected')
  @Get(':videoId/captions')
  @Cache({
    keyGenerator: (req) =>
      `videos:${req.params?.videoId ?? 'unknown'}:captions:org:${CollectionFilterUtil.resolveListCacheScope(req).organizationId || 'global'}:user:${req.user?.id ?? 'anonymous'}:access:${libraryCacheIdentity(req.user)}:query:${JSON.stringify(req.query)}`,
    tags: ['videos', 'captions'],
    ttl: 300, // 5 minutes
  })
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  @RequiredScopes(ApiKeyScope.VIDEOS_READ)
  async getCaptions(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Param('videoId') videoId: string,
    @Query() query: BaseQueryDto,
  ): Promise<JsonApiCollectionResponse> {
    const readScope = resolveTenantReadScope(user);
    // Verify video exists and user has access
    const video = await this.videosService.findOne(
      scopedWhere(readScope.organizationId, {
        ...brandRestrictionWhere(user),
        id: videoId,
      }),
    );

    if (!video) {
      return returnNotFound(this.constructorName, videoId);
    }

    const options = {
      customLabels,
      ...QueryDefaultsUtil.getPaginationDefaults(query),
    };

    // Build aggregation pipeline to get captions for this video (ingredient)
    const aggregate = {
      where: {
        ingredientId: videoId,
        isDeleted: false,
        organizationId: readScope.organizationId,
      },
      orderBy: { createdAt: -1 },
    };

    const data = await this.captionsService.findAll(aggregate, options);
    return serializeCollection(request, CaptionSerializer, data);
  }

  @Post(':videoId/captions')
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  @RequiredScopes(ApiKeyScope.VIDEOS_CREATE)
  async createVideoWithCaptions(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Param('videoId') videoId: string,
    @Body() createVideoWithCaptionsDto: CreateVideoWithCaptionsDto,
  ) {
    const url = `videos-captions:${this.constructorName}:createVideoWithCaptions:user:${user.id}:videoId:${videoId}`;
    const video = await this.videosService.findOne(
      scopedWhere(user.organizationId, {
        ...brandRestrictionWhere(user),
        id: videoId,
      }),
      [{ path: 'captions', where: scopedWhere(user.organizationId) }],
    );

    if (!video) {
      return returnNotFound(this.constructorName, videoId);
    }

    let caption: Caption | { id: string } | undefined;
    if (isEntityId(createVideoWithCaptionsDto.caption)) {
      caption =
        (await this.captionsService.findOne(
          scopedWhere(user.organizationId, {
            id: createVideoWithCaptionsDto.caption,
          }),
        )) ?? undefined;
    } else {
      caption = (video as unknown as { captions?: Array<{ id: string }> })
        .captions?.[0];
    }

    if (!caption) {
      return returnNotFound('Caption', videoId);
    }

    const { ingredientData, metadataData } =
      await this.sharedService.createMediaDocuments(user, {
        origin: IngredientOrigin.GENERATED,
        brandId: user.brandId,
        category: IngredientCategory.VIDEO,
        extension: MetadataExtension.MP4,
        label: generateLabel(),
        organizationId: user.organizationId,
        parentId: videoId,
        scope: AssetScope.USER,
        status: IngredientStatus.PROCESSING,
      });

    // Queue captions addition in files.genfeed service
    this.fileQueueService
      .processVideo({
        ingredientId: ingredientData.id.toString(),
        organizationId: user.organizationId,
        params: {
          // @ts-expect-error TS2339
          captionContent: caption.content,
          inputPath: await this.processingVideoUrl(
            user.organizationId.toString(),
            videoId,
          ),
        },
        room: getUserRoomName(user.id),
        type: 'add-captions',
        userId: user.userId ?? user.id,
        websocketUrl: `/videos/${ingredientData.id}`,
      })
      .then(async (job) => {
        const result = await this.fileQueueService.waitForJob(job.jobId, 60000);
        const output = requireVideoOutputPath(result.outputPath);
        const ingredientId = String(ingredientData.id);

        this.filesClientService
          .uploadToS3(ingredientId, `videos`, {
            path: output,
            type: FileInputType.FILE,
          })
          .then(async (res) => {
            const isSettled = await settleSharedIngredientGeneration(
              this.ingredientsService,
              {
                data: {
                  ...(res.s3Key ? { s3Key: res.s3Key } : {}),
                  transformations: [TransformationCategory.CAPTIONED],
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

              const websocketUrl = `/videos/${ingredientId}`;
              await this.websocketService.publishVideoComplete(
                websocketUrl,
                {
                  captionId: caption.id,
                  eventType: WebSocketEventType.CAPTIONS_COMPLETED,
                  id: ingredientId,
                  status: WebSocketEventStatus.COMPLETED,
                },
                user.id,
                getUserRoomName(user.id),
              );
            }

            if (this.configService.isProduction) {
              try {
                fs.unlinkSync(output);
              } catch (error: unknown) {
                this.loggerService.warn(
                  `Failed to cleanup temp file: ${output}`,
                  error,
                );
              }
            }
          })
          .catch((error: unknown) => {
            this.loggerService.error(`${url} uploadToS3 failed`, error);
          });
      })
      .catch((error: unknown) => {
        this.loggerService.error(`${url} addCaptionsToVideo failed`, error);
      });

    return serializeSingle(request, IngredientSerializer, ingredientData);
  }
}
