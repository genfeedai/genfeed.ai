import { VideosService } from '@api/collections/videos/services/videos.service';
import {
  publicMediaListing,
  publicMediaOrderBy,
} from '@api/endpoints/public/utils/public-media-listing.util';
import { redirectToPublicMedia } from '@api/endpoints/public/utils/public-media-redirect.util';
import { Cache } from '@api/helpers/decorators/cache/cache.decorator';
import { AutoSwagger } from '@api/helpers/decorators/swagger/auto-swagger.decorator';
import { BaseQueryDto } from '@api/helpers/dto/base-query.dto';
import { customLabels } from '@api/helpers/utils/pagination.util';
import { QueryDefaultsUtil } from '@api/helpers/utils/query-defaults/query-defaults.util';
import {
  returnNotFound,
  serializeCollection,
  serializeSingle,
} from '@api/helpers/utils/response/response.util';
import { isEntityId } from '@api/helpers/validation/entity-id.validator';
import { FilesClientService } from '@api/services/files-microservice/client/files-client.service';
import { AuthorizedMediaUrlService } from '@api/services/media-urls/authorized-media-url.service';
import { resolveStoredIngredientFile } from '@api/services/media-urls/stored-ingredient-file.util';
import {
  AssetScope,
  IngredientCategory,
  IngredientStatus,
} from '@genfeedai/contracts';
import type {
  JsonApiCollectionResponse,
  JsonApiSingleResponse,
} from '@genfeedai/contracts/interfaces';
import { PublicVideoSerializer } from '@genfeedai/serializers';
import { ConfigService } from '@libs/config/config.service';
import { Public } from '@libs/decorators/public.decorator';
import { PrismaWhereQuery } from '@libs/interfaces/query.interface';
import { LoggerService } from '@libs/logger/logger.service';
import { CallerUtil } from '@libs/utils/caller/caller.util';
import { Controller, Get, Param, Query, Req, Res } from '@nestjs/common';
import type {
  Request as ExpressRequest,
  Response as ExpressResponse,
} from 'express';

@AutoSwagger()
@Public()
@Controller('public/videos')
export class PublicVideosController {
  private readonly constructorName: string = String(this.constructor.name);

  constructor(
    private readonly filesClientService: FilesClientService,
    private readonly videosService: VideosService,
    private readonly logger: LoggerService,
    private readonly mediaIssuer: AuthorizedMediaUrlService,
    private readonly config: ConfigService,
  ) {}

  @Get()
  @Cache({
    keyGenerator: (req) => `public:videos:${JSON.stringify(req.query)}`,
    tags: ['videos', 'public'],
    ttl: 600, // 10 minutes
  })
  async findPublicVideos(
    @Req() request: ExpressRequest,
    @Query() query: BaseQueryDto,
    @Query('tag') tag?: string,
    @Query('brand') brand?: string,
    @Query('format') _format?: string,
    @Query('isHighlighted') isHighlighted?: string,
    @Query('sortBy') sortBy?: string,
    @Query('hasPublicCreator') hasPublicCreator?: string,
  ): Promise<JsonApiCollectionResponse> {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;
    this.logger.log(url, { query });

    const options = {
      customLabels,
      ...QueryDefaultsUtil.getPaginationDefaults(query),
    };

    const listing = publicMediaListing(hasPublicCreator);
    const match: PrismaWhereQuery = {
      ...listing.where,
      category: IngredientCategory.VIDEO,
      isDeleted: false,
      scope: AssetScope.PUBLIC,
      status: {
        in: [IngredientStatus.GENERATED],
      },
    };

    // Filter by brand if provided
    if (brand && isEntityId(brand)) {
      match.brandId = brand;
    }

    // Only media an operator featured on the community page.
    if (isHighlighted === 'true') {
      match.isHighlighted = true;
    }

    // Filter by related tag label.
    if (tag) {
      match.tags = {
        some: { label: { contains: tag, mode: 'insensitive' } },
      };
    }

    const aggregate = {
      include: listing.include,
      orderBy: publicMediaOrderBy(sortBy),
      where: match,
    };

    const data = await this.videosService.findAll(aggregate, options);
    return serializeCollection(request, PublicVideoSerializer, data);
  }

  @Get(':videoId')
  @Cache({
    keyGenerator: (req) => `public:video:${req.params?.videoId ?? 'unknown'}`,
    tags: ['videos'],
    ttl: 1800, // 30 minutes
  })
  async getVideoMetadata(
    @Req() request: ExpressRequest,
    @Param('videoId') videoId: string,
  ): Promise<JsonApiSingleResponse> {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;

    if (!isEntityId(videoId)) {
      return returnNotFound(this.constructorName, videoId);
    }

    this.logger.log(url, { params: { videoId } });
    const video = await this.videosService.findOne({
      id: videoId,
      scope: AssetScope.PUBLIC,
      status: IngredientStatus.GENERATED,
    });

    if (!video) {
      return returnNotFound(this.constructorName, videoId);
    }

    return serializeSingle(request, PublicVideoSerializer, video);
  }

  /**
   * Unauthenticated byte stream, so it serves public-scope videos only. The
   * Topaz upscale flow used to lean on this route for user-scope videos; it
   * now hands the provider a presigned S3 URL instead.
   */
  @Get(':videoId/video.mp4')
  async getVideo(
    @Param('videoId') videoId: string,
    @Res() res: ExpressResponse,
  ): Promise<void> {
    if (this.config.isAuthorizedMediaDeliveryEnabled) {
      const [projection] = await this.mediaIssuer.projectPublicIngredients([
        videoId,
      ]);
      if (!projection?.grant.url) {
        res
          .status(404)
          .json({ error: 'Protected public media is unavailable' });
        return;
      }
      redirectToPublicMedia(res, projection.grant.url);
      return;
    }

    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;
    this.logger.log(url, { params: { videoId } });

    if (!isEntityId(videoId)) {
      returnNotFound(this.constructorName, videoId);
    }

    const video = await this.videosService.findOne({
      id: videoId,
      scope: AssetScope.PUBLIC,
    });

    if (!video) {
      return returnNotFound(this.constructorName, videoId);
    }

    try {
      const file = resolveStoredIngredientFile(video, 'videos');
      const fileStream = await this.filesClientService.getFileFromS3(
        file.key,
        file.type,
      );
      res.set({
        'Cache-Control': 'public, max-age=3600', // Cache for 1 hour
        'Content-Disposition': `inline; filename="${videoId}.mp4"`,
        'Content-Type': 'video/mp4',
      });
      fileStream.pipe(res);
      return;
    } catch (error: unknown) {
      this.logger.error(`${url} failed`, error);
      returnNotFound(this.constructorName, videoId);
    }
  }
}
