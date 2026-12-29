import { Readable } from 'node:stream';
import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { BrandCoverStyleService } from '@api/collections/brands/services/brand-cover-style.service';
import { ContentEvaluationProjectionService } from '@api/collections/evaluations/services/content-evaluation-projection.service';
import { IngredientCharacterFilterService } from '@api/collections/ingredients/services/ingredient-character-filter.service';
import { toAssetManager } from '@api/collections/ingredients/utils/ingredient-manage-access.util';
import { libraryCacheIdentity } from '@api/collections/ingredients/utils/library-brand-scope.util';
import { MetadataService } from '@api/collections/metadata/services/metadata.service';
import { buildVideoListAggregate } from '@api/collections/videos/controllers/video-list-query.util';
import { CreateVideoDto } from '@api/collections/videos/dto/create-video.dto';
import { VideosQueryDto } from '@api/collections/videos/dto/videos-query.dto';
import { VideoGenerationService } from '@api/collections/videos/services/video-generation.service';
import { VideosService } from '@api/collections/videos/services/videos.service';
import { VotesService } from '@api/collections/votes/services/votes.service';
import type { RequestWithContext as ExpressRequest } from '@api/common/middleware/request-context.middleware';
import { OrganizationModule } from '@api/common/organization-modules/organization-module.decorator';
import { DEFAULT_HTTP_TIMEOUT_MS } from '@api/constants/http-timeout.constant';
import { Cache } from '@api/helpers/decorators/cache/cache.decorator';
import {
  Credits,
  DeferCreditsUntilModelResolution,
} from '@api/helpers/decorators/credits/credits.decorator';
import { LogMethod } from '@api/helpers/decorators/log/log-method.decorator';
import { ApiKeyRoleGrant } from '@api/helpers/decorators/roles/roles.decorator';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { AutoSwagger } from '@api/helpers/decorators/swagger/auto-swagger.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import { UnclaimedAgentAccess } from '@api/helpers/guards/api-key/unclaimed-agent-access.decorator';
import { CreditsGuard } from '@api/helpers/guards/credits/credits.guard';
import {
  ModelsGuard,
  ValidateModel,
} from '@api/helpers/guards/models/models.guard';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { CreditsInterceptor } from '@api/helpers/interceptors/credits/credits.interceptor';
import { TenantReadPolicy } from '@api/helpers/interceptors/tenant-context/tenant-read-policy.decorator';
import { resolveTenantReadScope } from '@api/helpers/interceptors/tenant-context/tenant-read-scope.context';
import { brandRestrictionWhere } from '@api/helpers/utils/auth/api-key-brand-restriction.util';
import { CollectionFilterUtil } from '@api/helpers/utils/collection-filter/collection-filter.util';
import { EntityIdUtil } from '@api/helpers/utils/entity-id/entity-id.util';
import { isImageToVideoRequest } from '@api/helpers/utils/generation-defaults/generation-defaults.util';
import { IngredientFilterUtil } from '@api/helpers/utils/ingredient-filter/ingredient-filter.util';
import { customLabels } from '@api/helpers/utils/pagination.util';
import { QueryDefaultsUtil } from '@api/helpers/utils/query-defaults/query-defaults.util';
import {
  returnNotFound,
  serializeCollection,
  serializeSingle,
} from '@api/helpers/utils/response/response.util';
import { scopedWhere } from '@api/index';
import { FilesClientService } from '@api/services/files-microservice/client/files-client.service';
import { AuthorizedMediaUrlService } from '@api/services/media-urls/authorized-media-url.service';
import { MediaTaskModelService } from '@api/services/router/media-task-model.service';
import { RateLimit } from '@api/shared/decorators/rate-limit/rate-limit.decorator';
import { PopulatePatterns } from '@api/shared/utils/populate/populate.util';
import {
  ActivityEntityModel,
  ActivitySource,
  ApiKeyScope,
  IngredientCategory,
  MemberRole,
  ModelCategory,
} from '@genfeedai/contracts';
import type {
  JsonApiCollectionResponse,
  JsonApiSingleResponse,
} from '@genfeedai/contracts/interfaces';
import { VideoSerializer } from '@genfeedai/serializers';
import { ConfigService } from '@libs/config/config.service';
import {
  Body,
  Controller,
  Delete,
  Get,
  HttpException,
  HttpStatus,
  Optional,
  Param,
  Post,
  Query,
  Req,
  Res,
  SetMetadata,
  StreamableFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';

function toPlainRecord(value: unknown): Record<string, unknown> {
  const maybeDocument = value as {
    toObject?: () => Record<string, unknown>;
  };

  if (typeof maybeDocument.toObject === 'function') {
    return maybeDocument.toObject();
  }

  return value as Record<string, unknown>;
}

@AutoSwagger()
@Controller('videos')
@UseGuards(RolesGuard)
export class VideosController {
  private readonly constructorName: string = String(this.constructor.name);

  constructor(
    private readonly configService: ConfigService,
    private readonly videosService: VideosService,
    private readonly votesService: VotesService,
    private readonly filesClientService: FilesClientService,
    private readonly metadataService: MetadataService,
    private readonly videoGenerationService: VideoGenerationService,
    private readonly mediaIssuer: AuthorizedMediaUrlService,
    private readonly mediaTaskModel: MediaTaskModelService,
    @Optional()
    private readonly evaluationProjection?: ContentEvaluationProjectionService,
    @Optional()
    private readonly characterFilter?: IngredientCharacterFilterService,
    @Optional()
    private readonly brandCoverStyle?: BrandCoverStyleService,
  ) {}

  @Get()
  @Cache({
    keyGenerator: (req) => {
      const tenant = CollectionFilterUtil.resolveListCacheScope(req);
      return `videos:list:org:${tenant.organizationId || 'global'}:sessionOrg:${req.user?.organizationId ?? 'global'}:brand:${req.user?.brandId ?? 'global'}:user:${req.user?.userId ?? req.user?.id ?? 'anonymous'}:query:${JSON.stringify(req.query)}`;
    },
    tags: ['videos'],
    ttl: 300, // 5 minutes
  })
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  @RequiredScopes(ApiKeyScope.VIDEOS_READ)
  @UnclaimedAgentAccess()
  async findAll(
    @Req() request: ExpressRequest,
    @CurrentUser() user: User,
    @Query() query: VideosQueryDto,
  ): Promise<JsonApiCollectionResponse> {
    const tenant = CollectionFilterUtil.resolveListOrganizationId(
      query,
      user,
      request,
    );
    // `latest=true` shorthand for brand-scoped user videos with training sources
    // excluded, ordered by createdAt desc and capped at 50. Unlike the standard
    // list route there is no organization OR-branch and no isDefault branch;
    // it is scoped to the active organization and user while bypassing
    // status/scope/folder/parent/search.
    if (query.latest) {
      const latestIsDeleted = QueryDefaultsUtil.getIsDeletedDefault(false);
      const latestBrand = tenant.isOrganizationOverride
        ? tenant.brandId
        : user.brandId;

      const latestAggregate = {
        where: {
          AND: [
            {
              ...(latestBrand ? { brandId: latestBrand } : {}),
              category: IngredientCategory.VIDEO,
              isDeleted: latestIsDeleted,
              organizationId: tenant.organizationId,
              // Exclude training source videos by default
              trainingId: null,
              ...(!tenant.isOrganizationOverride
                ? { userId: user.userId ?? user.id }
                : {}),
            },
            IngredientFilterUtil.buildOriginFilter(query.origins),
          ],
        },
        orderBy: { createdAt: -1 },
      };

      const latestData = await this.videosService.findAll(latestAggregate, {
        limit: Math.min(Number(query.limit) || 10, 50),
        page: 1,
        pagination: true,
      });

      return serializeCollection(
        request,
        VideoSerializer,
        (await this.evaluationProjection?.attachToPage(latestData, {
          brandId: tenant.isOrganizationOverride
            ? tenant.brandId
            : user.brandId,
          contentType: 'video',
        })) ?? latestData,
      );
    }

    const options = {
      customLabels,
      ...QueryDefaultsUtil.getPaginationDefaults(query),
    };

    const aggregate = await buildVideoListAggregate(
      query,
      user,
      tenant,
      this.characterFilter,
    );

    const data = await this.videosService.findAll(aggregate, options);
    return serializeCollection(
      request,
      VideoSerializer,
      (await this.evaluationProjection?.attachToPage(data, {
        brandId: tenant.isOrganizationOverride ? tenant.brandId : user.brandId,
        contentType: 'video',
      })) ?? data,
    );
  }

  @TenantReadPolicy('selected')
  @Get(':videoId')
  @Cache({
    keyGenerator: (req) =>
      `video:${req.params?.videoId ?? 'unknown'}:org:${CollectionFilterUtil.resolveListCacheScope(req).organizationId || 'global'}:user:${req.user?.id ?? 'anonymous'}:access:${libraryCacheIdentity(req.user)}`,
    tags: ['videos'],
    ttl: 900, // 15 minutes
  })
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  @RequiredScopes(ApiKeyScope.VIDEOS_READ)
  @UnclaimedAgentAccess()
  async findOne(
    @Req() request: ExpressRequest,
    @Param('videoId') videoId: string,
    @CurrentUser() user: User,
  ): Promise<JsonApiSingleResponse> {
    const readScope = resolveTenantReadScope(user);
    const pipeline = {
      where: scopedWhere(readScope.organizationId, {
        ...brandRestrictionWhere(user),
        id: videoId,
        isDeleted: false,
        category: IngredientCategory.VIDEO,
      }),
    };

    const result = await this.videosService.findAll(pipeline, {
      pagination: false,
    });

    if (!result?.docs || result.docs.length === 0) {
      return returnNotFound(this.constructorName, videoId);
    }

    const data = result.docs[0];

    // Populate relationships that aren't in aggregation
    const populatedData = await this.videosService.findOne(
      scopedWhere(readScope.organizationId, {
        ...brandRestrictionWhere(user),
        id: videoId,
        isDeleted: false,
        category: IngredientCategory.VIDEO,
      }),
      [
        // Metadata has no organizationId; the scoped parent ingredient query
        // already bounds which metadata row can be reached.
        PopulatePatterns.metadataFull,
        PopulatePatterns.promptFull,
        PopulatePatterns.userMinimal,
        PopulatePatterns.brandMinimal,
        PopulatePatterns.organizationMinimal,
        { path: 'captions', where: scopedWhere(readScope.organizationId) },
        // Vote status is loaded via VotesService below. `votes` and `posts`
        // are not Ingredient relations (`postLinks` is the post link).
      ],
    );

    if (!populatedData) {
      return returnNotFound(this.constructorName, videoId);
    }

    // Merge evaluation from aggregation into populated data
    // Type assertion needed because aggregation adds 'evaluation' field not in IngredientDocument type
    const evaluation = (data as unknown as Record<string, unknown>).evaluation;
    const mergedData: Record<string, unknown> = {
      ...toPlainRecord(populatedData),
      evaluation,
    };

    const vote = await this.votesService.findOneSelect(
      {
        entityId: videoId,
        entityModel: ActivityEntityModel.INGREDIENT,
        userId: user.userId ?? user.id,
      },
      { id: true },
    );

    mergedData.hasVoted = !!vote;

    return serializeSingle(
      request,
      VideoSerializer,
      (await this.evaluationProjection?.attachToItem(mergedData, {
        brandId: readScope.brandId,
        contentType: 'video',
      })) ?? mergedData,
    );
  }

  @Get(':videoId/thumbnail')
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  @RequiredScopes(ApiKeyScope.VIDEOS_READ)
  async getThumbnail(
    @Param('videoId') videoId: string,
    @CurrentUser() user: User,
    @Res({ passthrough: true }) res: Response,
    @Query('timeInSeconds') timeInSeconds?: number,
    @Query('width') width?: number,
    @Query('title') title?: string,
    @Query('brandId') brandId?: string,
  ): Promise<StreamableFile> {
    const video = await this.videosService.findOne({
      ...brandRestrictionWhere(user),
      id: videoId,
      organizationId: user.organizationId,
    });

    if (!video) {
      throw new HttpException(
        {
          detail: `Video with id ${videoId} not found`,
          title: 'Video not found',
        },
        HttpStatus.NOT_FOUND,
      );
    }

    try {
      let videoUrl = `${this.configService.ingredientsEndpoint}/videos/${videoId}`;
      if (this.configService.isAuthorizedMediaDeliveryEnabled) {
        const [projection] = await this.mediaIssuer.projectIngredients(
          {
            organizationId: user.organizationId,
            userId: user.userId ?? user.id,
            brandId: user.brandId,
          },
          [videoId],
        );
        if (!projection?.grant.url)
          throw new Error('Protected preview is unavailable');
        videoUrl = projection.grant.url;
      }

      // The same brand style the YouTube publish applies, so the preview is
      // the file that gets sent.
      const coverStyle = await this.brandCoverStyle?.resolveCoverStyle(
        brandId,
        user.organizationId,
      );
      const { thumbnailUrl } = await this.filesClientService.generateThumbnail(
        videoUrl,
        videoId,
        timeInSeconds ? Number(timeInSeconds) : undefined,
        width ? Number(width) : undefined,
        title?.trim() ? title.trim().slice(0, 120) : undefined,
        true,
        coverStyle,
      );

      const thumbnailResponse = await fetch(thumbnailUrl, {
        signal: AbortSignal.timeout(DEFAULT_HTTP_TIMEOUT_MS),
      });
      if (!thumbnailResponse.ok) {
        throw new HttpException(
          {
            detail: `Failed to download thumbnail from ${thumbnailUrl}`,
            title: 'Failed to download thumbnail',
          },
          HttpStatus.INTERNAL_SERVER_ERROR,
        );
      }

      const fileStream = Readable.fromWeb(
        thumbnailResponse.body as unknown as import('stream/web').ReadableStream,
      );

      // Set response headers
      // @ts-expect-error TS2339
      res.set({
        'Content-Disposition': `inline; filename="thumbnail-${videoId}.jpg"`,
        'Content-Type': 'image/jpeg',
      });

      return new StreamableFile(fileStream);
    } catch (error: unknown) {
      throw new HttpException(
        {
          detail:
            (error as Error)?.message ||
            'An error occurred while generating the thumbnail',
          title: 'Failed to generate thumbnail',
        },
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  @Delete(':videoId')
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  @RequiredScopes(ApiKeyScope.VIDEOS_DELETE)
  async remove(
    @Req() request: ExpressRequest,
    @Param('videoId') videoId: string,
    @CurrentUser() user: User,
  ) {
    // Find the video first to ensure it exists and belongs to the user or is part of the same organization
    const video = await this.videosService.findOne(
      scopedWhere(user.organizationId, {
        ...brandRestrictionWhere(user),
        id: videoId,
        category: IngredientCategory.VIDEO,
      }),
    );

    if (!video) {
      return returnNotFound(this.constructorName, videoId);
    }

    const canonicalVideoId = EntityIdUtil.resolveCanonicalId(video, videoId);
    const data = await this.videosService.softDeleteOneScoped({
      editor: toAssetManager(user),
      id: canonicalVideoId,
      organizationId: user.organizationId,
    });

    if (data) {
      await this.metadataService.removeByIngredient(
        canonicalVideoId,
        user.organizationId,
      );
    }

    return data
      ? serializeSingle(request, VideoSerializer, data)
      : returnNotFound(this.constructorName, videoId);
  }

  @Post()
  @SetMetadata('roles', [
    'superadmin',
    MemberRole.OWNER,
    MemberRole.ADMIN,
    MemberRole.CREATOR,
  ])
  @Credits({
    description: 'Video generation',
    settlement: 'completion',
    source: ActivitySource.VIDEO_GENERATION,
  })
  @DeferCreditsUntilModelResolution()
  @ValidateModel({ category: ModelCategory.VIDEO })
  @OrganizationModule('playground')
  @UseGuards(CreditsGuard, ModelsGuard)
  @UseInterceptors(CreditsInterceptor)
  @RateLimit({ limit: 30, scope: 'organization', windowMs: 60 * 1000 })
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  @RequiredScopes(ApiKeyScope.VIDEOS_CREATE)
  @ApiKeyRoleGrant(ApiKeyScope.VIDEOS_CREATE)
  @UnclaimedAgentAccess()
  async create(
    @Req() request: ExpressRequest,
    @Body() createVideoDto: CreateVideoDto,
    @CurrentUser() user: User,
  ): Promise<JsonApiSingleResponse> {
    return this.videoGenerationService.generateVideo(
      user,
      // Editing a clip needs its own model, so no saved default applies there.
      createVideoDto.sourceVideoId
        ? createVideoDto
        : await this.mediaTaskModel.withPersonalDefault(
            isImageToVideoRequest(createVideoDto) ? 'image-to-video' : 'video',
            user,
            createVideoDto,
          ),
      request,
    );
  }
}
