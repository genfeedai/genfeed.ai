import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { ApprovePostFollowUpDto } from '@api/collections/post-follow-ups/dto/approve-post-follow-up.dto';
import { CreatePostFollowUpDto } from '@api/collections/post-follow-ups/dto/create-post-follow-up.dto';
import { ListPostFollowUpsQueryDto } from '@api/collections/post-follow-ups/dto/list-post-follow-ups-query.dto';
import { ResolveManualPostFollowUpDto } from '@api/collections/post-follow-ups/dto/resolve-manual-post-follow-up.dto';
import { UpdatePostFollowUpDto } from '@api/collections/post-follow-ups/dto/update-post-follow-up.dto';
import { PostFollowUpsService } from '@api/collections/post-follow-ups/services/post-follow-ups.service';
import { OrganizationModule } from '@api/common/organization-modules/organization-module.decorator';
import { AnyMemberWrite } from '@api/helpers/decorators/roles/roles.decorator';
import { AssignedBrandsOnly } from '@api/helpers/decorators/scopes/assigned-brands-only.decorator';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { AutoSwagger } from '@api/helpers/decorators/swagger/auto-swagger.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import { TenantReadPolicy } from '@api/helpers/interceptors/tenant-context/tenant-read-policy.decorator';
import { resolveTenantReadScope } from '@api/helpers/interceptors/tenant-context/tenant-read-scope.context';
import {
  API_KEY_POST_READ_SCOPES,
  API_KEY_POSTING_CONFIGURATION_SCOPES,
  assertApiKeyPublishingScope,
} from '@api/helpers/utils/auth/api-key-publishing-scope.util';
import {
  serializeCollection,
  serializeSingle,
} from '@api/helpers/utils/response/response.util';
import { ApiKeyScope } from '@genfeedai/contracts';
import { PostFollowUpSerializer } from '@genfeedai/serializers';
import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';

@AutoSwagger()
@ApiTags('PostFollowUps')
@OrganizationModule('publishing')
@AssignedBrandsOnly()
@Controller('post-follow-ups')
export class PostFollowUpsController {
  constructor(private readonly service: PostFollowUpsService) {}

  @AnyMemberWrite()
  @Post()
  @RequiredScopes(...API_KEY_POSTING_CONFIGURATION_SCOPES)
  async create(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Body() dto: CreatePostFollowUpDto,
  ) {
    const data = await this.service.create(
      user.organizationId,
      user.id,
      dto,
      user.allowedBrandIds,
    );
    return serializeSingle(request, PostFollowUpSerializer, data);
  }

  @TenantReadPolicy('selected')
  @RequiredScopes(...API_KEY_POST_READ_SCOPES)
  @Get()
  async list(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Query() query: ListPostFollowUpsQueryDto,
  ) {
    const readScope = resolveTenantReadScope(user);
    const data = await this.service.list(
      readScope.organizationId,
      query,
      user.allowedBrandIds,
    );
    return serializeCollection(request, PostFollowUpSerializer, {
      docs: data,
    });
  }

  @TenantReadPolicy('selected')
  @RequiredScopes(...API_KEY_POST_READ_SCOPES)
  @Get(':id')
  async get(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Param('id') id: string,
  ) {
    const readScope = resolveTenantReadScope(user);
    const data = await this.service.get(
      readScope.organizationId,
      id,
      user.allowedBrandIds,
    );
    return serializeSingle(request, PostFollowUpSerializer, data);
  }

  @AnyMemberWrite()
  @Patch(':id')
  @RequiredScopes(...API_KEY_POSTING_CONFIGURATION_SCOPES)
  async update(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Param('id') id: string,
    @Body() dto: UpdatePostFollowUpDto,
  ) {
    const data = await this.service.update(
      user.organizationId,
      id,
      dto,
      user.allowedBrandIds,
    );
    return serializeSingle(request, PostFollowUpSerializer, data);
  }

  /**
   * Approval is a person's review of exactly what is stored. A key that may
   * only draft or schedule cannot give it.
   */
  @AnyMemberWrite()
  @RequiredScopes(ApiKeyScope.POSTS_APPROVE)
  @Post(':id/approve')
  async approve(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Param('id') id: string,
    @Body() dto: ApprovePostFollowUpDto,
  ) {
    assertApiKeyPublishingScope(user, 'approve');
    const data = await this.service.approve(
      user.organizationId,
      user.id,
      id,
      dto.reviewFingerprint,
      user.allowedBrandIds,
    );
    return serializeSingle(request, PostFollowUpSerializer, data);
  }

  @AnyMemberWrite()
  @Post(':id/resolve-manual')
  @RequiredScopes(...API_KEY_POSTING_CONFIGURATION_SCOPES)
  async resolveManual(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Param('id') id: string,
    @Body() dto: ResolveManualPostFollowUpDto,
  ) {
    const data = await this.service.resolveManual(
      user.organizationId,
      id,
      dto.outcome,
      user.allowedBrandIds,
    );
    return serializeSingle(request, PostFollowUpSerializer, data);
  }

  @AnyMemberWrite()
  @Delete(':id')
  @RequiredScopes(...API_KEY_POSTING_CONFIGURATION_SCOPES)
  async cancel(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Param('id') id: string,
  ) {
    const data = await this.service.cancel(
      user.organizationId,
      id,
      user.allowedBrandIds,
    );
    return serializeSingle(request, PostFollowUpSerializer, data);
  }
}
