import { MusicsService } from '@api/collections/musics/services/musics.service';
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
import { PublicMusicSerializer } from '@genfeedai/serializers';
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
@Controller('public/musics')
export class PublicMusicsController {
  private readonly constructorName: string = String(this.constructor.name);

  constructor(
    private readonly filesClientService: FilesClientService,
    private readonly musicsService: MusicsService,
    private readonly logger: LoggerService,
    private readonly mediaIssuer: AuthorizedMediaUrlService,
    private readonly config: ConfigService,
  ) {}

  @Get()
  @Cache({
    keyGenerator: (req) => `public:musics:${JSON.stringify(req.query)}`,
    tags: ['musics', 'public'],
    ttl: 600, // 10 minutes
  })
  async findPublicMusics(
    @Req() request: ExpressRequest,
    @Query() query: BaseQueryDto,
    @Query('tag') tag?: string,
    @Query('brand') brand?: string,
  ): Promise<JsonApiCollectionResponse> {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;
    this.logger.log(url, { query });

    const options = {
      customLabels,
      ...QueryDefaultsUtil.getPaginationDefaults(query),
    };

    const matchQuery: PrismaWhereQuery = {
      category: IngredientCategory.MUSIC,
      isDeleted: false,
      scope: AssetScope.PUBLIC,
      status: IngredientStatus.GENERATED,
    };

    // Filter by brand if provided
    if (brand && isEntityId(brand)) {
      matchQuery.brandId = brand;
    }

    // Filter by related tag label.
    if (tag) {
      matchQuery.tags = {
        some: { label: { contains: tag, mode: 'insensitive' } },
      };
    }

    const aggregate = { where: matchQuery, orderBy: { createdAt: -1 } };

    const data = await this.musicsService.findAll(aggregate, options);
    return serializeCollection(request, PublicMusicSerializer, data);
  }

  @Get(':musicId')
  @Cache({
    keyGenerator: (req) => `public:music:${req.params?.musicId ?? 'unknown'}`,
    tags: ['musics'],
    ttl: 1800, // 30 minutes
  })
  async getMusicMetadata(
    @Req() request: ExpressRequest,
    @Param('musicId') musicId: string,
  ): Promise<JsonApiSingleResponse> {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;

    if (!isEntityId(musicId)) {
      return returnNotFound(this.constructorName, musicId);
    }

    this.logger.log(url, { params: { musicId } });
    const music = await this.musicsService.findOne(
      {
        id: musicId,
        category: IngredientCategory.MUSIC,
        scope: AssetScope.PUBLIC,
        status: IngredientStatus.GENERATED,
      },
      ['metadata', 'brand'],
    );

    if (!music) {
      return returnNotFound(this.constructorName, musicId);
    }

    return serializeSingle(request, PublicMusicSerializer, music);
  }

  @Get(':musicId/audio.mp3')
  async getMusic(
    @Param('musicId') musicId: string,
    @Res() res: ExpressResponse,
  ): Promise<void> {
    if (this.config.isAuthorizedMediaDeliveryEnabled) {
      const [projection] = await this.mediaIssuer.projectPublicIngredients([
        musicId,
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

    const music = await this.musicsService.findOneSelect(
      {
        id: musicId,
        category: IngredientCategory.MUSIC,
        scope: AssetScope.PUBLIC,
        status: IngredientStatus.GENERATED,
      },
      { id: true, s3Key: true },
    );

    if (!music) {
      res.status(404).json({ error: 'Music not found' });
      return;
    }

    try {
      const file = resolveStoredIngredientFile(music, 'musics');
      const fileStream = await this.filesClientService.getFileFromS3(
        file.key,
        file.type,
      );
      res.set({
        'Cache-Control': 'public, max-age=3600', // Cache for 1 hour
        'Content-Disposition': `inline; filename="${musicId}.mp3"`,
        'Content-Type': 'audio/mpeg',
      });
      fileStream.pipe(res);
      return;
    } catch {
      res.status(404).json({ error: 'Music file not found' });
      return;
    }
  }
}
