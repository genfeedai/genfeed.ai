import { ImagesService } from '@api/collections/images/services/images.service';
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
import { PopulatePatterns } from '@api/shared/utils/populate/populate.util';
import {
  AssetScope,
  IngredientCategory,
  IngredientStatus,
} from '@genfeedai/contracts';
import type {
  JsonApiCollectionResponse,
  JsonApiSingleResponse,
} from '@genfeedai/contracts/interfaces';
import { PublicIngredientSerializer } from '@genfeedai/serializers';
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
@Controller('public/images')
export class PublicImagesController {
  private readonly constructorName: string = String(this.constructor.name);

  constructor(
    private readonly filesClientService: FilesClientService,
    private readonly imagesService: ImagesService,
    private readonly logger: LoggerService,
    private readonly mediaIssuer: AuthorizedMediaUrlService,
    private readonly config: ConfigService,
  ) {}

  @Get()
  @Cache({
    keyGenerator: (req) => `public:images:${JSON.stringify(req.query)}`,
    tags: ['images', 'public'],
    ttl: 600, // 10 minutes
  })
  async findPublicImages(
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
    const matchQuery: PrismaWhereQuery = {
      ...listing.where,
      category: IngredientCategory.IMAGE,
      isDeleted: false,
      scope: AssetScope.PUBLIC,
      status: {
        in: [IngredientStatus.GENERATED],
      },
    };

    // Filter by brand if provided
    if (brand && isEntityId(brand)) {
      matchQuery.brandId = brand;
    }

    // Only media an operator featured on the community page.
    if (isHighlighted === 'true') {
      matchQuery.isHighlighted = true;
    }

    // Filter by related tag label.
    if (tag) {
      matchQuery.tags = {
        some: { label: { contains: tag, mode: 'insensitive' } },
      };
    }

    const aggregate = {
      include: listing.include,
      orderBy: publicMediaOrderBy(sortBy),
      where: matchQuery,
    };

    const data = await this.imagesService.findAll(aggregate, options);
    return serializeCollection(request, PublicIngredientSerializer, data);
  }

  @Get(':imageId')
  @Cache({
    keyGenerator: (req) => `public:image:${req.params?.imageId ?? 'unknown'}`,
    tags: ['images'],
    ttl: 1800, // 30 minutes
  })
  async getImageMetadata(
    @Req() request: ExpressRequest,
    @Param('imageId') imageId: string,
  ): Promise<JsonApiSingleResponse> {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;

    if (!isEntityId(imageId)) {
      return returnNotFound(this.constructorName, imageId);
    }

    this.logger.log(url, { params: { imageId } });
    const image = await this.imagesService.findOne(
      {
        id: imageId,
        category: IngredientCategory.IMAGE,
        scope: AssetScope.PUBLIC,
        status: IngredientStatus.GENERATED,
      },
      [PopulatePatterns.metadataFull, PopulatePatterns.brandMinimal],
    );

    if (!image) {
      return returnNotFound(this.constructorName, imageId);
    }

    return serializeSingle(request, PublicIngredientSerializer, image);
  }

  @Get(':imageId/image.jpg')
  async getImage(
    @Param('imageId') imageId: string,
    @Res() res: ExpressResponse,
  ): Promise<void> {
    if (this.config.isAuthorizedMediaDeliveryEnabled) {
      const [projection] = await this.mediaIssuer.projectPublicIngredients([
        imageId,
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

    const image = await this.imagesService.findOne({
      id: imageId,
      category: IngredientCategory.IMAGE,
      scope: AssetScope.PUBLIC,
      status: IngredientStatus.GENERATED,
    });

    if (!image) {
      res.status(404).json({ error: 'Image not found' });
      return;
    }

    try {
      const file = resolveStoredIngredientFile(image, 'images');
      const fileStream = await this.filesClientService.getFileFromS3(
        file.key,
        file.type,
      );
      res.set({
        'Cache-Control': 'public, max-age=3600', // Cache for 1 hour
        'Content-Disposition': `inline; filename="${imageId}.jpg"`,
        'Content-Type': 'image/jpeg',
      });
      fileStream.pipe(res);
      return;
    } catch {
      res.status(404).json({ error: 'Image file not found' });
      return;
    }
  }
}
