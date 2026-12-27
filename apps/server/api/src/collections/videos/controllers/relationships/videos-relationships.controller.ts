import { AssignedBrandsOnly } from '@api/helpers/decorators/scopes/assigned-brands-only.decorator';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { TenantReadPolicy } from '@api/helpers/interceptors/tenant-context/tenant-read-policy.decorator';
import { brandRestrictionWhere } from '@api/helpers/utils/auth/api-key-brand-restriction.util';
/**
 * Videos Relationships Controller
 * Handles video relationship operations:
 * - Get video children (derived videos)
 * - Get video posts (published instances)
 */

import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { type IngredientDocument } from '@api/collections/ingredients/schemas/ingredient.schema';
import { type PostDocument } from '@api/collections/posts/post.schema';
import { PostsService } from '@api/collections/posts/services/posts.service';
import { VideosQueryDto } from '@api/collections/videos/dto/videos-query.dto';
import { VideosService } from '@api/collections/videos/services/videos.service';
import { LogMethod } from '@api/helpers/decorators/log/log-method.decorator';
import { AutoSwagger } from '@api/helpers/decorators/swagger/auto-swagger.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { customLabels } from '@api/helpers/utils/pagination.util';
import { QueryDefaultsUtil } from '@api/helpers/utils/query-defaults/query-defaults.util';
import { serializeCollection } from '@api/helpers/utils/response/response.util';
import { handleQuerySort } from '@api/helpers/utils/sort/sort.util';
import { AggregatePaginateResult } from '@api/types/aggregate-paginate-result';
import { ApiKeyScope } from '@genfeedai/contracts';
import type { JsonApiCollectionResponse } from '@genfeedai/contracts/interfaces';
import { PostSerializer, VideoSerializer } from '@genfeedai/serializers';
import { LoggerService } from '@libs/logger/logger.service';
import { Controller, Get, Param, Query, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';

@AutoSwagger()
@AssignedBrandsOnly('content')
@Controller('videos')
@UseGuards(RolesGuard)
export class VideosRelationshipsController {
  constructor(
    readonly loggerService: LoggerService,
    private readonly postsService: PostsService,
    private readonly videosService: VideosService,
  ) {}

  @Get(':videoId/children')
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  @RequiredScopes(ApiKeyScope.VIDEOS_READ)
  async findChildren(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Param('videoId') videoId: string,
    @Query() query: VideosQueryDto,
  ) {
    const options = {
      customLabels,
      ...QueryDefaultsUtil.getPaginationDefaults(query),
    };

    const isDeleted = QueryDefaultsUtil.getIsDeletedDefault(query.isDeleted);
    const aggregate = {
      where: {
        isDeleted,
        parentId: videoId,
        ...brandRestrictionWhere(user),
      },
      orderBy: handleQuerySort(query.sort),
    };

    const data: AggregatePaginateResult<IngredientDocument> =
      await this.videosService.findAll(aggregate, options);
    return serializeCollection(request, VideoSerializer, data);
  }

  @TenantReadPolicy('owner')
  @AssignedBrandsOnly()
  @Get(':videoId/posts')
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  @RequiredScopes(ApiKeyScope.VIDEOS_READ)
  async findAllPosts(
    @Req() request: Request,
    @Param('videoId') videoId: string,
    @CurrentUser() user: User,
    @Query() query: VideosQueryDto,
  ): Promise<JsonApiCollectionResponse> {
    const options = {
      customLabels,
      ...QueryDefaultsUtil.getPaginationDefaults(query),
    };

    const isDeleted = QueryDefaultsUtil.getIsDeletedDefault(query.isDeleted);
    const aggregate = {
      where: {
        ingredientLinks: { some: { ingredientId: videoId } },
        isDeleted,
        organizationId: user.organizationId,
        userId: user.userId ?? user.id,
        ...brandRestrictionWhere(user),
      },
      orderBy: handleQuerySort(query.sort),
    };

    const data: AggregatePaginateResult<PostDocument> =
      await this.postsService.findAll(aggregate, options);
    return serializeCollection(request, PostSerializer, data);
  }
}
