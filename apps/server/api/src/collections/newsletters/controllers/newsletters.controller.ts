import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { CreateNewsletterDto } from '@api/collections/newsletters/dto/create-newsletter.dto';
import { GenerateNewsletterDraftDto } from '@api/collections/newsletters/dto/generate-newsletter-draft.dto';
import { GenerateNewsletterTopicsDto } from '@api/collections/newsletters/dto/generate-newsletter-topics.dto';
import { NewslettersQueryDto } from '@api/collections/newsletters/dto/newsletters-query.dto';
import { UpdateNewsletterDto } from '@api/collections/newsletters/dto/update-newsletter.dto';
import { NewslettersService } from '@api/collections/newsletters/services/newsletters.service';
import { OrganizationModule } from '@api/common/organization-modules/organization-module.decorator';
import { ApiKeyReadAccess } from '@api/helpers/decorators/scopes/api-key-read-access.decorator';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { AutoSwagger } from '@api/helpers/decorators/swagger/auto-swagger.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { TenantReadPolicy } from '@api/helpers/interceptors/tenant-context/tenant-read-policy.decorator';
import { resolveTenantReadScope } from '@api/helpers/interceptors/tenant-context/tenant-read-scope.context';
import { extractRequestContext } from '@api/helpers/utils/auth/auth.util';
import {
  serializeCollection,
  serializeSingle,
} from '@api/helpers/utils/response/response.util';
import { TextTaskModelService } from '@api/services/text-task-model/text-task-model.service';
import {
  RateLimit,
  RateLimitPresets,
} from '@api/shared/decorators/rate-limit/rate-limit.decorator';
import { ApiKeyScope } from '@genfeedai/contracts';
import { NewsletterSerializer } from '@genfeedai/serializers';
import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';

@AutoSwagger()
@Controller('newsletters')
@UseGuards(RolesGuard)
@OrganizationModule('publishing')
export class NewslettersController {
  constructor(
    private readonly newslettersService: NewslettersService,
    private readonly textTaskModel: TextTaskModelService,
  ) {}

  @Get()
  @ApiKeyReadAccess()
  async findAll(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Query() query: NewslettersQueryDto,
  ) {
    const ctx = extractRequestContext(user, query);
    const data = await this.newslettersService.findAllScoped(ctx, query, {
      limit: query.limit,
      page: query.page,
    });

    return serializeCollection(request, NewsletterSerializer, {
      docs: data.docs,
      limit: data.limit,
      page: data.page,
      pages: data.totalPages,
      total: data.totalDocs,
    });
  }

  @TenantReadPolicy('selected')
  @Get(':id')
  @ApiKeyReadAccess()
  async findOne(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Param('id') id: string,
  ) {
    const readScope = resolveTenantReadScope(user);
    const ctx = {
      ...extractRequestContext(user),
      organizationId: readScope.organizationId,
      brandId: readScope.brandId ?? '',
    };
    const data = await this.newslettersService.findOneScoped(id, ctx);
    return serializeSingle(request, NewsletterSerializer, data);
  }

  @Post()
  @RequiredScopes(ApiKeyScope.ADMIN)
  async create(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Body() dto: CreateNewsletterDto,
  ) {
    const ctx = extractRequestContext(user);
    const data = await this.newslettersService.createScoped(dto, ctx);
    return serializeSingle(request, NewsletterSerializer, data);
  }

  @Patch(':id')
  @RequiredScopes(ApiKeyScope.ADMIN)
  async patch(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Param('id') id: string,
    @Body() dto: UpdateNewsletterDto,
  ) {
    const ctx = extractRequestContext(user);

    if (dto.action === 'approve') {
      const data = await this.newslettersService.approveScoped(id, ctx);
      return serializeSingle(request, NewsletterSerializer, data);
    }

    if (dto.action === 'publish') {
      const data = await this.newslettersService.publishScoped(id, ctx);
      return serializeSingle(request, NewsletterSerializer, data);
    }

    const data = await this.newslettersService.updateScoped(id, dto, ctx);
    return serializeSingle(request, NewsletterSerializer, data);
  }

  @Post('topic-proposals')
  @RequiredScopes(ApiKeyScope.ADMIN)
  async topicProposals(
    @CurrentUser() user: User,
    @Body() dto: GenerateNewsletterTopicsDto,
  ) {
    const ctx = extractRequestContext(user);
    return {
      data: await this.newslettersService.generateTopicProposals(dto, ctx),
    };
  }

  @RateLimit(RateLimitPresets.generationStart)
  @Post('generate-draft')
  @RequiredScopes(ApiKeyScope.ADMIN)
  async generateDraft(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Body() dto: GenerateNewsletterDraftDto,
  ) {
    const ctx = extractRequestContext(user);
    const model = await this.textTaskModel.personalDefault('copywriting', ctx);
    const { notice, ...data } = await this.newslettersService.generateDraft(
      { ...dto, model },
      ctx,
    );
    const serialized = serializeSingle(request, NewsletterSerializer, data);
    return notice ? { ...serialized, meta: { notice } } : serialized;
  }

  @TenantReadPolicy('selected')
  @Get(':id/context')
  @ApiKeyReadAccess()
  async context(@CurrentUser() user: User, @Param('id') id: string) {
    const readScope = resolveTenantReadScope(user);
    const ctx = {
      ...extractRequestContext(user),
      organizationId: readScope.organizationId,
      brandId: readScope.brandId ?? '',
    };
    return {
      data: await this.newslettersService.getContextPreview(id, ctx),
    };
  }
}
