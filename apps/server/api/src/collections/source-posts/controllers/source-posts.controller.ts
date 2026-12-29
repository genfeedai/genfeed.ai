import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { SourcePostDraftActionDto } from '@api/collections/source-posts/dto/source-post-action.dto';
import { SourcePostsQueryDto } from '@api/collections/source-posts/dto/source-posts-query.dto';
import { SourcePostLibraryService } from '@api/collections/source-posts/services/source-post-library.service';
import { SourcePostsService } from '@api/collections/source-posts/services/source-posts.service';
import { OrganizationModule } from '@api/common/organization-modules/organization-module.decorator';
import { RolesDecorator } from '@api/helpers/decorators/roles/roles.decorator';
import { ApiKeyReadAccess } from '@api/helpers/decorators/scopes/api-key-read-access.decorator';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import { BrandScopeQueryDto } from '@api/helpers/dto/brand-scope-query.dto';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { resolveRequiredBrandRequestContext } from '@api/helpers/utils/auth/auth.util';
import {
  serializeCollection,
  serializeSingle,
} from '@api/helpers/utils/response/response.util';
import { ApiKeyScope, MemberRole } from '@genfeedai/contracts';
import { SourcePostSerializer } from '@genfeedai/serializers';
import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';

@ApiTags('Source Posts')
@Controller('source-posts')
@UseGuards(RolesGuard)
@OrganizationModule('discovery')
export class SourcePostsController {
  constructor(
    private readonly sourcePostsService: SourcePostsService,
    private readonly sourcePostLibraryService: SourcePostLibraryService,
  ) {}

  @Get()
  @ApiKeyReadAccess()
  async findAll(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Query() query: SourcePostsQueryDto,
  ) {
    const context = resolveRequiredBrandRequestContext(user, query);
    const result = await this.sourcePostsService.listByBrand(context, query);
    return serializeCollection(request, SourcePostSerializer, {
      ...result,
      totalDocs: result.total,
      totalPages: result.pages,
    });
  }

  @Get(':id')
  @ApiKeyReadAccess()
  async findOne(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Query() query: BrandScopeQueryDto,
    @Param('id') id: string,
  ) {
    const context = resolveRequiredBrandRequestContext(user, query);
    const post = await this.sourcePostsService.findOneScoped(id, context);
    return serializeSingle(request, SourcePostSerializer, post);
  }

  @Post(':id/actions/draft')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @HttpCode(HttpStatus.OK)
  createDraft(
    @CurrentUser() user: User,
    @Query() query: BrandScopeQueryDto,
    @Param('id') id: string,
    @Body() body: SourcePostDraftActionDto,
  ) {
    const context = resolveRequiredBrandRequestContext(user, query);
    return this.sourcePostsService.createDraftFromPost(id, context, body);
  }

  /**
   * Saves one of the brand's own synced posts as a Genfeed post, its media
   * copied into the Library, so it can be repurposed to other channels.
   */
  @Post(':id/actions/save')
  // It writes a post and Library media, so read-only members (analytics, support) are refused.
  @RolesDecorator(
    MemberRole.OWNER,
    MemberRole.ADMIN,
    MemberRole.CREATOR,
    MemberRole.USER,
  )
  @RequiredScopes(ApiKeyScope.ADMIN)
  @HttpCode(HttpStatus.OK)
  saveAsPost(
    @CurrentUser() user: User,
    @Query() query: BrandScopeQueryDto,
    @Param('id') id: string,
  ) {
    const context = resolveRequiredBrandRequestContext(user, query);
    return this.sourcePostLibraryService.saveAsPost(id, context);
  }
}
