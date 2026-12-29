import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { CreateSocialSourceDto } from '@api/collections/social-sources/dto/create-social-source.dto';
import { ImportSocialPostDto } from '@api/collections/social-sources/dto/import-social-post.dto';
import { ScheduleHistoryImportDto } from '@api/collections/social-sources/dto/schedule-history-import.dto';
import { SocialSourcesQueryDto } from '@api/collections/social-sources/dto/social-sources-query.dto';
import { SyncSocialSourceDto } from '@api/collections/social-sources/dto/sync-social-source.dto';
import { UpdateSocialSourceDto } from '@api/collections/social-sources/dto/update-social-source.dto';
import { ValidateSocialSourceDto } from '@api/collections/social-sources/dto/validate-social-source.dto';
import { SocialSourceHistoryImportService } from '@api/collections/social-sources/services/social-source-history-import.service';
import { SocialSourcesService } from '@api/collections/social-sources/services/social-sources.service';
import { OrganizationModule } from '@api/common/organization-modules/organization-module.decorator';
import { FeatureFlag } from '@api/feature-flag/feature-flag.decorator';
import { AnyMemberWrite } from '@api/helpers/decorators/roles/roles.decorator';
import { ApiKeyReadAccess } from '@api/helpers/decorators/scopes/api-key-read-access.decorator';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import { BrandScopeQueryDto } from '@api/helpers/dto/brand-scope-query.dto';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { API_KEY_BRAND_EDIT_SCOPES } from '@api/helpers/utils/auth/api-key-route-scope-sets.util';
import { resolveRequiredBrandRequestContext } from '@api/helpers/utils/auth/auth.util';
import {
  serializeCollection,
  serializeSingle,
} from '@api/helpers/utils/response/response.util';
import { SocialSourceSerializer } from '@genfeedai/serializers';
import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';

@ApiTags('Social Sources')
@FeatureFlag('automation')
@OrganizationModule('discovery')
@Controller('social-sources')
@UseGuards(RolesGuard)
export class SocialSourcesController {
  constructor(
    private readonly socialSourcesService: SocialSourcesService,
    private readonly historyImportService: SocialSourceHistoryImportService,
  ) {}

  @Get('feed')
  @ApiKeyReadAccess()
  getFeed(@CurrentUser() user: User, @Query() query: SocialSourcesQueryDto) {
    const context = resolveRequiredBrandRequestContext(user, query);
    return this.socialSourcesService.getFeed(context, query);
  }

  @AnyMemberWrite()
  @Post('validate')
  @RequiredScopes(...API_KEY_BRAND_EDIT_SCOPES)
  @HttpCode(HttpStatus.OK)
  validate(
    @CurrentUser() user: User,
    @Query() query: BrandScopeQueryDto,
    @Body() body: ValidateSocialSourceDto,
  ) {
    const context = resolveRequiredBrandRequestContext(user, query);
    return this.socialSourcesService.validateSource(
      body.platform,
      body.handle,
      context,
    );
  }

  @Post('import-post')
  @RequiredScopes(...API_KEY_BRAND_EDIT_SCOPES)
  @HttpCode(HttpStatus.OK)
  importPost(
    @CurrentUser() user: User,
    @Query() query: BrandScopeQueryDto,
    @Body() body: ImportSocialPostDto,
  ) {
    const context = resolveRequiredBrandRequestContext(user, query);
    return this.socialSourcesService.importPostScoped(body, context);
  }

  @Post('sync')
  @RequiredScopes(...API_KEY_BRAND_EDIT_SCOPES)
  @HttpCode(HttpStatus.OK)
  syncBrand(
    @CurrentUser() user: User,
    @Query() query: BrandScopeQueryDto,
    @Body() body: SyncSocialSourceDto,
  ) {
    const context = resolveRequiredBrandRequestContext(user, query);
    return this.socialSourcesService.syncBrand(context, {
      limit: body.limit,
    });
  }

  @Get()
  @ApiKeyReadAccess()
  async findAll(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Query() query: SocialSourcesQueryDto,
  ) {
    const context = resolveRequiredBrandRequestContext(user, query);
    const result = await this.socialSourcesService.findAllScoped(
      context,
      query,
    );
    return serializeCollection(request, SocialSourceSerializer, result);
  }

  @Post()
  @RequiredScopes(...API_KEY_BRAND_EDIT_SCOPES)
  async create(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Body() body: CreateSocialSourceDto,
  ) {
    const context = resolveRequiredBrandRequestContext(user);
    const source = await this.socialSourcesService.createScoped(body, context);
    return serializeSingle(request, SocialSourceSerializer, source);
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
    const source = await this.socialSourcesService.findOneScoped(id, context);
    return serializeSingle(request, SocialSourceSerializer, source);
  }

  @Patch(':id')
  @RequiredScopes(...API_KEY_BRAND_EDIT_SCOPES)
  async update(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Query() query: BrandScopeQueryDto,
    @Param('id') id: string,
    @Body() body: UpdateSocialSourceDto,
  ) {
    const context = resolveRequiredBrandRequestContext(user, query);
    const source = await this.socialSourcesService.updateScoped(
      id,
      body,
      context,
    );
    return serializeSingle(request, SocialSourceSerializer, source);
  }

  @Delete(':id')
  @RequiredScopes(...API_KEY_BRAND_EDIT_SCOPES)
  async remove(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Query() query: BrandScopeQueryDto,
    @Param('id') id: string,
  ) {
    const context = resolveRequiredBrandRequestContext(user, query);
    const source = await this.socialSourcesService.removeScoped(id, context);
    return serializeSingle(request, SocialSourceSerializer, source);
  }

  /**
   * Queue (or re-queue) the import of a connected account's existing posts,
   * whatever was chosen when it connected. The run itself happens in the
   * workflow queue and reports back through `metadata.historyImport` on the
   * account's own-account source.
   */
  @Post('history-import')
  @RequiredScopes(...API_KEY_BRAND_EDIT_SCOPES)
  @HttpCode(HttpStatus.ACCEPTED)
  scheduleHistoryImport(
    @CurrentUser() user: User,
    @Query() query: BrandScopeQueryDto,
    @Body() body: ScheduleHistoryImportDto,
  ) {
    const context = resolveRequiredBrandRequestContext(user, query);
    return this.historyImportService.scheduleForCredential({
      brandId: context.brandId,
      credentialId: body.credentialId,
      isRequestedByUser: true,
      organizationId: context.organizationId,
      userId: context.userId,
    });
  }

  @Post(':id/sync')
  @RequiredScopes(...API_KEY_BRAND_EDIT_SCOPES)
  @HttpCode(HttpStatus.OK)
  syncOne(
    @CurrentUser() user: User,
    @Query() query: BrandScopeQueryDto,
    @Param('id') id: string,
    @Body() body: SyncSocialSourceDto,
  ) {
    const context = resolveRequiredBrandRequestContext(user, query);
    return this.socialSourcesService.syncSource(id, context, {
      limit: body.limit,
    });
  }
}
