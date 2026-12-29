import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { AgentMessagesService } from '@api/collections/agent-messages/services/agent-messages.service';
import { buildAgentMessageBrandWhere } from '@api/collections/agent-messages/utils/agent-message-brand.util';
import { BulkUpdateAgentThreadsDto } from '@api/collections/agent-threads/dto/bulk-update-agent-threads.dto';
import { CreateAgentThreadDto } from '@api/collections/agent-threads/dto/create-agent-thread.dto';
import { UpdateAgentThreadDto } from '@api/collections/agent-threads/dto/update-agent-thread.dto';
import { UpdateAgentThreadContextDto } from '@api/collections/agent-threads/dto/update-agent-thread-context.dto';
import { AgentThreadAccessService } from '@api/collections/agent-threads/services/agent-thread-access.service';
import { AgentThreadsService } from '@api/collections/agent-threads/services/agent-threads.service';
import { AgentTurnClaimsService } from '@api/collections/agent-threads/services/agent-turn-claims.service';
import {
  buildAgentThreadActor,
  resolveAgentThreadReadOrganizationId,
} from '@api/collections/agent-threads/utils/agent-thread-actor.util';
import { withAgentThreadConfigFields } from '@api/collections/agent-threads/utils/agent-thread-config-fields.util';
import {
  resolveAgentThreadDatabaseUserId,
  resolveAgentThreadOrganizationId,
} from '@api/collections/agent-threads/utils/agent-thread-identity.util';
import {
  assertThreadArchivable,
  parseAgentThreadKind,
} from '@api/collections/agent-threads/utils/agent-thread-kind.util';
import { pickAgentThreadMetadata } from '@api/collections/agent-threads/utils/agent-thread-metadata.util';
import { resolveThreadModeForSource } from '@api/collections/agent-threads/utils/agent-thread-mode-for-source.util';
import { buildModelChoicesConfig } from '@api/collections/agent-threads/utils/agent-thread-model-choices.util';
import { TeammateMentionsService } from '@api/collections/mentions/services/teammate-mentions.service';
import { UsersService } from '@api/collections/users/services/users.service';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { FeatureFlag } from '@api/feature-flag/feature-flag.decorator';
import { ApiKeyReadAccess } from '@api/helpers/decorators/scopes/api-key-read-access.decorator';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { WithoutBrandLimit } from '@api/helpers/decorators/scopes/without-brand-limit.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import {
  PaginationQueryDto,
  resolvePageWindow,
} from '@api/helpers/dto/pagination-query.dto';
import { DesktopKeyActsIn } from '@api/helpers/guards/api-key/desktop-key-organization.decorator';
import { TenantReadPolicy } from '@api/helpers/interceptors/tenant-context/tenant-read-policy.decorator';
import { resolveTenantReadScope } from '@api/helpers/interceptors/tenant-context/tenant-read-scope.context';
import { API_KEY_CONTENT_GENERATION_SCOPES } from '@api/helpers/utils/auth/api-key-route-scope-sets.util';
import { ErrorResponse } from '@api/helpers/utils/error-response/error-response.util';
import {
  serializeCollection,
  serializeSingle,
} from '@api/helpers/utils/response/response.util';
import { AgentScopeContextService } from '@api/index';
import { setRequestMediaScope } from '@api/services/media-urls/request-media-scope';
import { RateLimit } from '@api/shared/decorators/rate-limit/rate-limit.decorator';
import { AgentThreadStatus, ApiKeyScope } from '@genfeedai/contracts';
import { isAgentExternalRuntimeKey } from '@genfeedai/contracts/constants';
import {
  AgentThreadSerializer,
  ThreadMessageSerializer,
} from '@genfeedai/serializers';
import { LoggerService } from '@libs/logger/logger.service';
import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';

/** Thread-list page size when the client does not ask for one. */
const DEFAULT_THREADS_PAGE_SIZE = 50;

@WithoutBrandLimit('own-conversation')
@ApiTags('Agent Threads')
@FeatureFlag('agent')
@Controller('agent/threads')
export class AgentThreadsController {
  constructor(
    private readonly agentThreadsService: AgentThreadsService,
    private readonly agentThreadAccessService: AgentThreadAccessService,
    private readonly agentScopeContextService: AgentScopeContextService,
    private readonly agentMessagesService: AgentMessagesService,
    private readonly teammateMentionsService: TeammateMentionsService,
    private readonly usersService: UsersService,
    private readonly loggerService: LoggerService,
    private readonly agentTurnClaimsService: AgentTurnClaimsService,
  ) {}

  @TenantReadPolicy('owner')
  @Get()
  @ApiKeyReadAccess()
  @ApiOperation({
    summary:
      'List user agent threads (optional brand scope for single-brand workspace chat)',
  })
  async listThreads(
    @Req() req: Request,
    @CurrentUser() user: User,
    @Query('status') status?: string,
    @Query('brand') brand?: string,
    @Query('source') source?: string,
    @Query() pagination: PaginationQueryDto = {},
    @Query('kind') kind?: string,
    @Query('parentThreadId') parentThreadId?: string,
    @Query('owner') owner?: string,
  ) {
    try {
      const organizationId = resolveAgentThreadOrganizationId(user);
      const dbUserId = await this.resolveDatabaseUserId(user);
      const listAccess = await this.agentThreadAccessService.resolveListAccess(
        buildAgentThreadActor(user, organizationId, dbUserId),
        owner,
      );
      const parsedStatus = Object.values(AgentThreadStatus).includes(
        status as AgentThreadStatus,
      )
        ? (status as AgentThreadStatus)
        : undefined;
      // Brand selected → hard filter to that brand. Brand cleared → full org.
      const brandId = brand?.trim() ? brand.trim() : undefined;
      // Entry-point filter (`agent`, `proactive`).
      const threadSource = source?.trim() ? source.trim() : undefined;
      const threads = await this.agentThreadsService.getUserThreads(
        dbUserId,
        organizationId,
        parsedStatus,
        brandId,
        threadSource,
        resolvePageWindow(pagination, DEFAULT_THREADS_PAGE_SIZE),
        {
          kind: parseAgentThreadKind(kind),
          ownerWhere: listAccess.ownerWhere,
          parentThreadId: parentThreadId?.trim() || undefined,
        },
      );
      return serializeCollection(
        req,
        AgentThreadSerializer,
        await this.agentThreadAccessService.attachAccessLevels(
          listAccess,
          threads,
        ),
      );
    } catch (error: unknown) {
      return ErrorResponse.handle(error, this.loggerService, 'listThreads');
    }
  }

  @Get(':threadId/messages')
  @ApiKeyReadAccess()
  @DesktopKeyActsIn('thread')
  @ApiOperation({ summary: 'Get messages for a thread' })
  async getMessages(
    @Req() req: Request,
    @Param('threadId') threadId: string,
    @CurrentUser() user: User,
    @Query('limit') limit?: string,
    @Query('cursor') cursor?: string,
  ) {
    try {
      const organizationId = resolveAgentThreadReadOrganizationId(req, user);
      const { historyBrandIds: brandIds } = await this.assertThreadAccess(
        user,
        organizationId,
        threadId,
        'view',
        req,
      );
      const messageLimit = limit ? Number.parseInt(limit, 10) : 50;

      const page = await this.agentMessagesService.getMessagesPage(
        threadId,
        organizationId,
        { brandIds, cursor, limit: messageLimit },
      );

      const chronological = await this.teammateMentionsService.attachMentions(
        organizationId,
        [...page.docs].reverse(),
      );

      return serializeCollection(req, ThreadMessageSerializer, {
        docs: chronological,
        hasMore: page.hasMore,
        limit: messageLimit,
        nextCursor: page.nextCursor,
      });
    } catch (error: unknown) {
      return ErrorResponse.handle(error, this.loggerService, 'getMessages');
    }
  }

  @TenantReadPolicy('selected')
  @Get(':threadId/messages/:messageId/artifact-references')
  @ApiKeyReadAccess()
  @ApiOperation({
    summary: 'Resolve canonical artifact references for a thread message',
  })
  async resolveMessageArtifactReferences(
    @Param('threadId') threadId: string,
    @Param('messageId') messageId: string,
    @CurrentUser() user: User,
  ) {
    try {
      const organizationId = resolveTenantReadScope({
        organizationId: resolveAgentThreadOrganizationId(user),
        brandId: user.brandId,
      }).organizationId;
      const access = await this.assertThreadAccess(
        user,
        organizationId,
        threadId,
        'view',
      );
      const references =
        await this.agentMessagesService.resolveMessageArtifactReferences(
          threadId,
          messageId,
          organizationId,
          { client: 'api', deployment: 'server' },
          await this.agentThreadAccessService.resolveRecordReach(user, access),
        );

      return { data: references };
    } catch (error: unknown) {
      return ErrorResponse.handle(
        error,
        this.loggerService,
        'resolveMessageArtifactReferences',
      );
    }
  }

  @TenantReadPolicy('selected')
  @Get(':threadId/messages/:messageId')
  @ApiKeyReadAccess()
  @ApiOperation({ summary: 'Get a single thread message' })
  async getMessage(
    @Req() req: Request,
    @Param('threadId') threadId: string,
    @Param('messageId') messageId: string,
    @CurrentUser() user: User,
  ) {
    try {
      const organizationId = resolveTenantReadScope({
        organizationId: resolveAgentThreadOrganizationId(user),
        brandId: user.brandId,
      }).organizationId;
      const access = await this.assertThreadAccess(
        user,
        organizationId,
        threadId,
        'view',
        req,
      );
      const message = await this.agentMessagesService.findOne({
        ...buildAgentMessageBrandWhere(access.historyBrandIds),
        id: messageId,
        organizationId: organizationId,
        threadId,
      });

      return serializeSingle(req, ThreadMessageSerializer, message);
    } catch (error: unknown) {
      return ErrorResponse.handle(error, this.loggerService, 'getMessage');
    }
  }

  @TenantReadPolicy('selected')
  @Get(':threadId')
  @ApiKeyReadAccess()
  @DesktopKeyActsIn('thread')
  @ApiOperation({ summary: 'Get thread by ID' })
  async getThread(
    @Req() req: Request,
    @Param('threadId') threadId: string,
    @CurrentUser() user: User,
  ) {
    try {
      const organizationId = resolveTenantReadScope({
        organizationId: resolveAgentThreadOrganizationId(user),
        brandId: user.brandId,
      }).organizationId;
      const access = await this.assertThreadAccess(
        user,
        organizationId,
        threadId,
        'view',
      );
      const thread = await this.agentThreadsService.findOne({
        id: threadId,
        isDeleted: false,
        organizationId: organizationId,
      });
      if (!thread) throw new NotFoundException('Thread', threadId);
      return serializeSingle(req, AgentThreadSerializer, {
        ...withAgentThreadConfigFields(thread),
        accessLevel: access.accessLevel,
        canManageShares: access.canManageShares,
      });
    } catch (error: unknown) {
      return ErrorResponse.handle(error, this.loggerService, 'getThread');
    }
  }

  @Post()
  @DesktopKeyActsIn('current')
  @RequiredScopes(...API_KEY_CONTENT_GENERATION_SCOPES)
  @RateLimit({ limit: 30, scope: 'user', windowMs: 60_000 })
  @ApiOperation({ summary: 'Create a new agent thread' })
  async createThread(
    @Req() req: Request,
    @Body() body: CreateAgentThreadDto,
    @CurrentUser() user: User,
  ) {
    try {
      const organizationId = resolveAgentThreadOrganizationId(user);
      const dbUserId = await this.resolveDatabaseUserId(user);
      const preparedScope = await this.agentScopeContextService.prepareForTurn({
        organizationId,
        requestedBrandId: body.brandId,
        userId: dbUserId,
      });
      const source = body.source || 'web';
      const thread = await this.agentThreadsService.create({
        ...preparedScope.initialScopeFields,
        organizationId,
        ...(body.runtimeKey ? { runtimeKey: body.runtimeKey } : {}),
        ...buildModelChoicesConfig(body.modelChoices),
        source,
        title: body.title,
        userId: dbUserId,
        mode: resolveThreadModeForSource(
          await this.agentThreadsService.resolveSavedMode(dbUserId),
          source,
        ),
      });
      return serializeSingle(
        req,
        AgentThreadSerializer,
        withAgentThreadConfigFields(thread),
      );
    } catch (error: unknown) {
      return ErrorResponse.handle(error, this.loggerService, 'createThread');
    }
  }

  @Patch(':threadId/context')
  @RequiredScopes(...API_KEY_CONTENT_GENERATION_SCOPES)
  @ApiOperation({ summary: 'Compare-and-swap the thread brand context' })
  async updateThreadContext(
    @Req() req: Request,
    @Param('threadId') threadId: string,
    @Body() body: UpdateAgentThreadContextDto,
    @CurrentUser() user: User,
  ) {
    try {
      const organizationId = resolveAgentThreadOrganizationId(user);
      const userId = await this.resolveDatabaseUserId(user);
      const updated = await this.agentScopeContextService.mutateBrandScope({
        brandId: body.brandId,
        expectedContextVersion: body.expectedContextVersion,
        organizationId,
        threadId,
        userId,
        isApiKey: user.isApiKey,
        apiKeyId: user.apiKeyId,
        scopes: user.scopes,
      });

      return serializeSingle(
        req,
        AgentThreadSerializer,
        withAgentThreadConfigFields(updated),
      );
    } catch (error: unknown) {
      return ErrorResponse.handle(
        error,
        this.loggerService,
        'updateThreadContext',
      );
    }
  }

  @Patch()
  @RequiredScopes(ApiKeyScope.ADMIN)
  @ApiOperation({
    summary:
      "Bulk-update the current user's threads by filter (currently archives all active threads)",
  })
  async bulkUpdateThreads(
    @Body() body: BulkUpdateAgentThreadsDto,
    @CurrentUser() user: User,
  ) {
    try {
      // Mass-by-filter: no ids, acts on the caller's own ACTIVE threads
      // (optionally brand-scoped). Only the archive transition is supported today.
      if (body.status !== AgentThreadStatus.ARCHIVED) {
        throw new BadRequestException(
          "Only { status: 'archived' } is supported for bulk thread updates",
        );
      }

      const organizationId = resolveAgentThreadOrganizationId(user);
      const dbUserId = await this.resolveDatabaseUserId(user);
      const brandId = body.brandId?.trim() ? body.brandId.trim() : undefined;

      return {
        archivedCount: await this.agentThreadsService.archiveAllThreads(
          dbUserId,
          organizationId,
          brandId,
        ),
      };
    } catch (error: unknown) {
      return ErrorResponse.handle(
        error,
        this.loggerService,
        'bulkUpdateThreads',
      );
    }
  }

  @Patch(':threadId')
  @RequiredScopes(...API_KEY_CONTENT_GENERATION_SCOPES)
  @ApiOperation({ summary: 'Update thread metadata or status' })
  async updateThread(
    @Req() req: Request,
    @Param('threadId') threadId: string,
    @Body() body: UpdateAgentThreadDto,
    @CurrentUser() user: User,
  ) {
    try {
      const organizationId = resolveAgentThreadOrganizationId(user);
      const userId = await this.resolveDatabaseUserId(user);
      const owned = await this.agentThreadsService.findOne({
        id: threadId,
        organizationId,
        userId,
        isDeleted: false,
      });
      if (!owned) throw new NotFoundException('Thread', threadId);
      assertThreadArchivable(owned, body.status);
      // Choosing Genfeed is how a member takes a thread off a computer.
      if (body.runtimeKey && !isAgentExternalRuntimeKey(body.runtimeKey)) {
        await this.agentTurnClaimsService.moveToCloud(threadId, organizationId);
      }
      const updated =
        body.status === AgentThreadStatus.ARCHIVED
          ? await this.agentThreadsService.archiveThread(
              threadId,
              organizationId,
            )
          : body.status === AgentThreadStatus.ACTIVE
            ? await this.agentThreadsService.unarchiveThread(
                threadId,
                organizationId,
              )
            : await this.agentThreadsService.updateThreadMetadata(
                threadId,
                organizationId,
                pickAgentThreadMetadata(body),
              );
      return serializeSingle(
        req,
        AgentThreadSerializer,
        withAgentThreadConfigFields(updated),
      );
    } catch (error: unknown) {
      return ErrorResponse.handle(error, this.loggerService, 'updateThread');
    }
  }

  private async assertThreadAccess(
    user: User,
    organizationId: string,
    threadId: string,
    need: 'view' | 'collaborate',
    req?: Request,
  ) {
    const userId = await this.resolveDatabaseUserId(user);
    const access = await this.agentThreadAccessService.assertAccess(
      buildAgentThreadActor(user, organizationId, userId),
      threadId,
      need,
    );
    // Sign the thread's own media for this member (#9962).
    if (req) {
      setRequestMediaScope(
        req,
        await this.agentThreadAccessService.mediaScopeFor(
          userId,
          access.thread,
        ),
      );
    }
    return { ...access, userId };
  }

  private async resolveDatabaseUserId(user: User): Promise<string> {
    return resolveAgentThreadDatabaseUserId(user, this.usersService);
  }
}
