import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { BrandAccessService } from '@api/authorization/brand-access/brand-access.service';
import { CreateScheduledConversationDto } from '@api/collections/scheduled-conversations/dto/create-scheduled-conversation.dto';
import { UpdateScheduledConversationDto } from '@api/collections/scheduled-conversations/dto/update-scheduled-conversation.dto';
import type { ScheduledConversationDocument } from '@api/collections/scheduled-conversations/schemas/scheduled-conversation.schema';
import { ScheduledConversationRunnerService } from '@api/collections/scheduled-conversations/services/scheduled-conversation-runner.service';
import { ScheduledConversationsService } from '@api/collections/scheduled-conversations/services/scheduled-conversations.service';
import {
  toWorkflowSchedulePrincipal,
  type WorkflowSchedulePrincipal,
} from '@api/collections/workflows/utils/workflow-schedule-actor.util';
import { OrganizationModule } from '@api/common/organization-modules/organization-module.decorator';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { ApiKeyReadAccess } from '@api/helpers/decorators/scopes/api-key-read-access.decorator';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import { TenantReadPolicy } from '@api/helpers/interceptors/tenant-context/tenant-read-policy.decorator';
import { resolveTenantReadScope } from '@api/helpers/interceptors/tenant-context/tenant-read-scope.context';
import { API_KEY_CONTENT_GENERATION_SCOPES } from '@api/helpers/utils/auth/api-key-route-scope-sets.util';
import {
  serializeCollection,
  serializeSingle,
} from '@api/helpers/utils/response/response.util';
import { isEntityId } from '@api/helpers/validation/entity-id.validator';
import {
  RateLimit,
  RateLimitPresets,
} from '@api/shared/decorators/rate-limit/rate-limit.decorator';
import { ApiKeyScope } from '@genfeedai/contracts';
import type {
  JsonApiCollectionResponse,
  JsonApiSingleResponse,
} from '@genfeedai/contracts/interfaces';
import { ScheduledConversationSerializer } from '@genfeedai/serializers';
import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UnauthorizedException,
} from '@nestjs/common';
import { ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';

const ENTITY_NAME = 'ScheduledConversation';

/**
 * Conversations an agent holds on a cron (for example "plan this week's
 * content" every Sunday at 6 PM), listed on the Automation Scheduled page.
 * Every route is scoped to the session organization and to a brand the
 * caller can reach.
 */
@ApiTags('Scheduled Conversations')
@OrganizationModule('automation')
@Controller('scheduled-conversations')
export class ScheduledConversationsController {
  constructor(
    private readonly scheduledConversations: ScheduledConversationsService,
    private readonly runner: ScheduledConversationRunnerService,
    private readonly brandAccess: BrandAccessService,
  ) {}

  @TenantReadPolicy('selected')
  @Get()
  @ApiKeyReadAccess()
  @ApiOperation({ summary: "List a brand's scheduled conversations" })
  @ApiQuery({
    description: 'Defaults to the session brand',
    name: 'brandId',
    required: false,
  })
  async findAll(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Query('brandId') queryBrandId?: string,
  ): Promise<JsonApiCollectionResponse> {
    const override = this.organizationOverride(user);
    const docs = override
      ? // A verified superadmin reading another organization: every brand
        // there, or the one named.
        await this.scheduledConversations.list({
          brandId: queryBrandId?.trim() || undefined,
          organizationId: override,
        })
      : await this.listForMember(user, queryBrandId);
    return serializeCollection(request, ScheduledConversationSerializer, {
      docs,
      total: docs.length,
    });
  }

  @TenantReadPolicy('selected')
  @Get(':id')
  @ApiKeyReadAccess()
  @ApiOperation({ summary: 'Get a scheduled conversation' })
  async findOne(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Param('id') id: string,
  ): Promise<JsonApiSingleResponse> {
    const override = this.organizationOverride(user);
    if (override) {
      const data = isEntityId(id)
        ? await this.scheduledConversations.findOne(id, {
            organizationId: override,
          })
        : null;
      if (!data) {
        throw new NotFoundException(ENTITY_NAME, id);
      }
      return serializeSingle(request, ScheduledConversationSerializer, data);
    }
    const principal = this.principal(user);
    const row = await this.authorizedRow(principal, id);
    const data = await this.scheduledConversations.findOne(row.id, {
      organizationId: principal.organizationId,
    });
    return serializeSingle(request, ScheduledConversationSerializer, data);
  }

  @Post()
  @RequiredScopes(ApiKeyScope.ADMIN)
  @ApiOperation({ summary: 'Schedule a conversation' })
  async create(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Body() dto: CreateScheduledConversationDto,
  ): Promise<JsonApiSingleResponse> {
    const principal = this.principal(user);
    const brandId = await this.authorizedBrandId(principal, user, dto.brandId);
    const data = await this.scheduledConversations.create({
      brandId,
      dto,
      organizationId: principal.organizationId,
      principal,
      userId: principal.userId,
    });
    return serializeSingle(request, ScheduledConversationSerializer, data);
  }

  @Patch(':id')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @ApiOperation({
    summary: 'Edit, pause (isEnabled=false) or resume a scheduled conversation',
  })
  async update(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Param('id') id: string,
    @Body() dto: UpdateScheduledConversationDto,
  ): Promise<JsonApiSingleResponse> {
    const principal = this.principal(user);
    const row = await this.authorizedRow(principal, id);
    const data = await this.scheduledConversations.update(
      row.id,
      { organizationId: principal.organizationId },
      dto,
      principal,
    );
    if (!data) {
      throw new NotFoundException(ENTITY_NAME, id);
    }
    return serializeSingle(request, ScheduledConversationSerializer, data);
  }

  @Delete(':id')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @ApiOperation({ summary: 'Delete a scheduled conversation' })
  async remove(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Param('id') id: string,
  ): Promise<JsonApiSingleResponse> {
    const principal = this.principal(user);
    const row = await this.authorizedRow(principal, id);
    const data = await this.scheduledConversations.remove(row.id, {
      organizationId: principal.organizationId,
    });
    if (!data) {
      throw new NotFoundException(ENTITY_NAME, id);
    }
    return serializeSingle(request, ScheduledConversationSerializer, data);
  }

  @RateLimit(RateLimitPresets.generationStart)
  @Post(':id/run-now')
  @RequiredScopes(...API_KEY_CONTENT_GENERATION_SCOPES)
  @ApiOperation({
    summary:
      "Send the prompt now as a new turn in the schedule's thread, as the caller",
  })
  async runNow(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Param('id') id: string,
  ): Promise<JsonApiSingleResponse> {
    const principal = this.principal(user);
    const row = await this.authorizedRow(principal, id);
    const scope = { organizationId: principal.organizationId };
    const acknowledgement = await this.runner.runNow(row.id, scope, principal);
    if (!acknowledgement) {
      throw new NotFoundException(ENTITY_NAME, id);
    }
    const data = await this.scheduledConversations.findOne(row.id, scope);
    return serializeSingle(request, ScheduledConversationSerializer, data);
  }

  private async listForMember(user: User, queryBrandId: string | undefined) {
    const principal = this.principal(user);
    const brandId = await this.authorizedBrandId(principal, user, queryBrandId);
    return this.scheduledConversations.list({
      brandId,
      organizationId: principal.organizationId,
    });
  }

  /**
   * The organization a verified superadmin selected for this read, when it is
   * not their own session organization; reads then run in that organization.
   */
  private organizationOverride(user: User): string | undefined {
    const scope = resolveTenantReadScope(user);
    return scope.isOrganizationOverride ? scope.organizationId : undefined;
  }

  private principal(user: User): WorkflowSchedulePrincipal {
    if (!user.organizationId) {
      throw new UnauthorizedException(
        'Invalid organization context. Please sign in again.',
      );
    }
    return toWorkflowSchedulePrincipal(user);
  }

  /** The requested brand, else the session brand, checked live for the caller. */
  private async authorizedBrandId(
    principal: WorkflowSchedulePrincipal,
    user: User,
    requested: string | undefined,
  ): Promise<string> {
    const brandId = requested?.trim() || user.brandId;
    if (!brandId || !isEntityId(brandId)) {
      throw new BadRequestException(
        'Choose a brand: scheduled conversations belong to a brand.',
      );
    }
    await this.brandAccess.assert(principal, brandId);
    return brandId;
  }

  /** A row of the caller's organization on a brand they can reach, else 404. */
  private async authorizedRow(
    principal: WorkflowSchedulePrincipal,
    id: string,
  ): Promise<ScheduledConversationDocument> {
    const row = isEntityId(id)
      ? await this.scheduledConversations.findRow(id, {
          organizationId: principal.organizationId,
        })
      : null;
    if (!row) {
      throw new NotFoundException(ENTITY_NAME, id);
    }
    await this.brandAccess.assert(principal, row.brandId);
    return row;
  }
}
