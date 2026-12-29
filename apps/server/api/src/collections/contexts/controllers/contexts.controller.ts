import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { toWorkflowActor } from '@api/authorization/brand-access/workflow-actor.util';
import { AddEntryDto } from '@api/collections/contexts/dto/add-entry.dto';
import { AutoCreateContextDto } from '@api/collections/contexts/dto/autocreate.dto';
import { BackfillContextEmbeddingsDto } from '@api/collections/contexts/dto/backfill-context-embeddings.dto';
import { ContextsQueryDto } from '@api/collections/contexts/dto/contexts-query.dto';
import { CreateContextDto } from '@api/collections/contexts/dto/create-context.dto';
import { EnhancePromptDto } from '@api/collections/contexts/dto/enhance-prompt.dto';
import { QueryContextDto } from '@api/collections/contexts/dto/query.dto';
import { UpdateContextDto } from '@api/collections/contexts/dto/update-context.dto';
import { ContextsService } from '@api/collections/contexts/services/contexts.service';
import { resolveKnowledgeActor } from '@api/collections/contexts/utils/knowledge-actor.util';
import { LogMethod } from '@api/helpers/decorators/log/log-method.decorator';
import {
  AnyMemberWrite,
  RolesDecorator,
} from '@api/helpers/decorators/roles/roles.decorator';
import { ApiKeyReadAccess } from '@api/helpers/decorators/scopes/api-key-read-access.decorator';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { AutoSwagger } from '@api/helpers/decorators/swagger/auto-swagger.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { SubscriptionGuard } from '@api/helpers/guards/subscription/subscription.guard';
import { TenantReadPolicy } from '@api/helpers/interceptors/tenant-context/tenant-read-policy.decorator';
import { resolveTenantReadScope } from '@api/helpers/interceptors/tenant-context/tenant-read-scope.context';
import {
  serializeCollection,
  serializeSingle,
} from '@api/helpers/utils/response/response.util';
import { ApiKeyScope, MemberRole } from '@genfeedai/contracts';
import {
  ContextBaseSerializer,
  ContextEntrySerializer,
} from '@genfeedai/serializers';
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
  UseGuards,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';

@AutoSwagger()
@ApiTags('Contexts')
@Controller('contexts')
export class ContextsController {
  constructor(private readonly contextsService: ContextsService) {}

  /**
   * Create a new context base
   */
  @Post()
  @RequiredScopes(ApiKeyScope.ADMIN)
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async create(
    @Req() req: Request,
    @Body() dto: CreateContextDto,
    @CurrentUser() user: User,
  ) {
    const organization = user.organizationId;
    const dbUserId = user.userId ?? user.id;
    const data = await this.contextsService.create(dto, organization, dbUserId);
    return serializeSingle(req, ContextBaseSerializer, data);
  }

  /**
   * List context bases, one page at a time
   */
  @TenantReadPolicy('selected')
  @Get()
  @ApiKeyReadAccess()
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async findAll(
    @Req() req: Request,
    @CurrentUser() user: User,
    @Query() query: ContextsQueryDto = new ContextsQueryDto(),
  ) {
    const organization = resolveTenantReadScope(user).organizationId;

    const result = await this.contextsService.findAll(
      organization,
      {
        category: query.category,
        isActive: query.isActive ? query.isActive === 'true' : undefined,
        search: query.search,
      },
      { limit: query.limit, page: query.page },
    );
    return serializeCollection(req, ContextBaseSerializer, result);
  }

  /**
   * Get one context base
   */
  @TenantReadPolicy('selected')
  @Get(':contextId')
  @ApiKeyReadAccess()
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async findOne(
    @Req() req: Request,
    @Param('contextId') contextId: string,
    @CurrentUser() user: User,
  ) {
    const organization = resolveTenantReadScope(user).organizationId;
    const data = await this.contextsService.findOne(contextId, organization);
    return serializeSingle(req, ContextBaseSerializer, data);
  }

  /**
   * Update context base
   */
  @Patch(':contextId')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async update(
    @Req() req: Request,
    @Param('contextId') contextId: string,
    @Body() dto: UpdateContextDto,
    @CurrentUser() user: User,
  ) {
    const organization = user.organizationId;
    const data = await this.contextsService.update(
      contextId,
      dto,
      organization,
    );
    return serializeSingle(req, ContextBaseSerializer, data);
  }

  /**
   * Delete context base
   */
  @Delete(':contextId')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async remove(
    @Param('contextId') contextId: string,
    @CurrentUser() user: User,
  ) {
    const organization = user.organizationId;
    await this.contextsService.remove(contextId, organization);
    return { message: 'Context base deleted successfully' };
  }

  /**
   * Add entry to context base
   */
  @Post(':contextId/entries')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async addEntry(
    @Req() req: Request,
    @Param('contextId') contextId: string,
    @Body() dto: AddEntryDto,
    @CurrentUser() user: User,
  ) {
    const organization = user.organizationId;
    const data = await this.contextsService.addEntry(
      contextId,
      dto,
      organization,
      undefined,
      { origin: 'ACTOR', actor: toWorkflowActor(resolveKnowledgeActor(user)) },
    );
    return serializeSingle(req, ContextEntrySerializer, data);
  }

  @Post(':contextId/embeddings/backfill')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @UseGuards(RolesGuard)
  @RolesDecorator(MemberRole.OWNER, MemberRole.ADMIN)
  async backfillEmbeddings(
    @Req() req: Request,
    @Param('contextId') contextId: string,
    @Body() dto: BackfillContextEmbeddingsDto,
    @CurrentUser() user: User,
  ) {
    const actor = toWorkflowActor(resolveKnowledgeActor(user));
    const result = await this.contextsService.backfillEmbeddings(
      contextId,
      actor.organizationId,
      actor,
      dto,
    );
    return {
      ...serializeSingle(req, ContextBaseSerializer, result.contextBase),
      meta: result.admission,
    };
  }

  /**
   * Remove entry from context base
   */
  @Delete(':contextId/entries/:entryId')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async removeEntry(
    @Param('contextId') contextId: string,
    @Param('entryId') entryId: string,
    @CurrentUser() user: User,
  ) {
    const organization = user.organizationId;
    await this.contextsService.removeEntry(contextId, entryId, organization);
    return { message: 'Entry removed successfully' };
  }

  /**
   * Auto-create context from social brand
   */
  @Post('autocreate')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async autoCreateFromAccount(
    @Req() req: Request,
    @Body() dto: AutoCreateContextDto,
    @CurrentUser() user: User,
  ) {
    // Pass the DB user ID (identity.userId), not the legacy auth provider user ID (user.id).
    const organization = user.organizationId;
    const dbUserId = user.userId ?? user.id;
    const data = await this.contextsService.autoCreateFromAccount(
      dto,
      organization,
      dbUserId?.toString(),
      { origin: 'ACTOR', actor: toWorkflowActor(resolveKnowledgeActor(user)) },
    );
    return serializeSingle(req, ContextBaseSerializer, data);
  }

  /**
   * Retrieve context entries for direct prompt injection.
   */
  @Post('enhance')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @UseGuards(SubscriptionGuard)
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async enhancePrompt(
    @Body() dto: EnhancePromptDto,
    @CurrentUser() user: User,
  ) {
    const organization = user.organizationId;
    const brandId = dto.brandId || user.brandId || undefined;
    return this.contextsService.enhancePrompt(
      { ...dto, brandId },
      organization,
      resolveKnowledgeActor(user).userId,
    );
  }

  /**
   * Query context base
   */
  @AnyMemberWrite()
  @Post('query')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async queryContext(@Body() dto: QueryContextDto, @CurrentUser() user: User) {
    const organization = user.organizationId;
    return await this.contextsService.queryContext(
      dto,
      organization,
      resolveKnowledgeActor(user).userId,
    );
  }

  /**
   * Get context base stats
   */
  @TenantReadPolicy('selected')
  @Get(':contextId/stats')
  @ApiKeyReadAccess()
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async getStats(
    @Param('contextId') contextId: string,
    @CurrentUser() user: User,
  ) {
    const organization = resolveTenantReadScope(user).organizationId;
    return await this.contextsService.getStats(contextId, organization);
  }
}
