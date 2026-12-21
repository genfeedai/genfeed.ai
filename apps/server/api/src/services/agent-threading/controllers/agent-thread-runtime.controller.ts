import { getActionOriginContext } from '@api/action-origin/action-origin.context';
import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { AgentMessagesService } from '@api/collections/agent-messages/services/agent-messages.service';
import { AgentThreadAccessService } from '@api/collections/agent-threads/services/agent-thread-access.service';
import { AgentThreadsService } from '@api/collections/agent-threads/services/agent-threads.service';
import { UsersService } from '@api/collections/users/services/users.service';
import { FeatureFlag } from '@api/feature-flag/feature-flag.decorator';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import { TenantReadPolicy } from '@api/helpers/interceptors/tenant-context/tenant-read-policy.decorator';
import { API_KEY_CONTENT_GENERATION_SCOPES } from '@api/helpers/utils/auth/api-key-route-scope-sets.util';
import { ErrorResponse } from '@api/helpers/utils/error-response/error-response.util';
import { serializeSingle } from '@api/helpers/utils/response/response.util';
import { AgentScopeContextService } from '@api/index';
import { AgentOrchestratorService } from '@api/services/agent-orchestrator/agent-orchestrator.service';
import type { AgentTurnAcknowledgement } from '@api/services/agent-orchestrator/interfaces/agent-chat.interface';
import { AgentWorkObjectService } from '@api/services/agent-orchestrator/tools/agent-work-object.service';
import { buildAgentInitiatingPrincipal } from '@api/services/agent-orchestrator/utils/agent-initiating-principal.util';
import {
  AgentInputRequestResponseDto,
  AgentThreadUiActionDto,
  AgentWorkObjectActionDto,
  BranchAgentThreadDto,
} from '@api/services/agent-threading/dto/agent-thread-runtime.dto';
import { AgentThreadEngineService } from '@api/services/agent-threading/services/agent-thread-engine.service';
import {
  assertInputRequestAnswerable,
  isRecurringWorkflowRequest,
  resolveContinuationIdempotency,
  resolveInputContinuationContent,
  toInputRequestResponse,
} from '@api/services/agent-threading/utils/agent-input-request-response.util';
import {
  AGENT_THREAD_EVENTS_HAS_MORE_HEADER,
  AGENT_THREAD_EVENTS_MAX_PAGE_SIZE,
} from '@genfeedai/contracts/constants/agent-thread-events.constant';
import { AgentThreadSerializer } from '@genfeedai/serializers';
import { LoggerService } from '@libs/logger/logger.service';
import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  Query,
  Req,
  Res,
  UnauthorizedException,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request, Response } from 'express';

/** A requested page is never larger than the maximum; anything else means it. */
function resolveEventPageSize(limit: string): number {
  const requested = Number.parseInt(limit, 10);
  return requested > 0
    ? Math.min(requested, AGENT_THREAD_EVENTS_MAX_PAGE_SIZE)
    : AGENT_THREAD_EVENTS_MAX_PAGE_SIZE;
}

@ApiTags('Agent Threads')
@FeatureFlag('agent')
@Controller('agent/threads')
export class AgentThreadRuntimeController {
  constructor(
    private readonly agentThreadEngineService: AgentThreadEngineService,
    private readonly agentScopeContextService: AgentScopeContextService,
    private readonly agentThreadsService: AgentThreadsService,
    private readonly agentThreadAccessService: AgentThreadAccessService,
    private readonly agentMessagesService: AgentMessagesService,
    private readonly usersService: UsersService,
    private readonly agentOrchestratorService: AgentOrchestratorService,
    private readonly loggerService: LoggerService,
    private readonly workObjects: AgentWorkObjectService,
  ) {}

  @TenantReadPolicy('mutating')
  @Get(':threadId/snapshot')
  @ApiOperation({ summary: 'Get the current projected thread snapshot' })
  async getSnapshot(
    @Param('threadId') threadId: string,
    @CurrentUser() user: User,
  ) {
    try {
      const organizationId = this.resolveOrganizationId(user);
      const ownerUserId = await this.resolveThreadOwnerForRead(
        user,
        organizationId,
        threadId,
      );
      const snapshot = await this.agentThreadEngineService.getSnapshot(
        threadId,
        organizationId,
        ownerUserId,
      );
      return {
        activeRun: snapshot.activeRun ?? null,
        lastAssistantMessage: snapshot.lastAssistantMessage ?? null,
        lastSequence: snapshot.lastSequence,
        latestProposedPlan: snapshot.latestProposedPlan ?? null,
        latestUiBlocks: snapshot.latestUiBlocks ?? null,
        memorySummaryRefs: snapshot.memorySummaryRefs ?? [],
        pendingApprovals: snapshot.pendingApprovals ?? [],
        pendingInputRequests: snapshot.pendingInputRequests ?? [],
        profileSnapshot: snapshot.profileSnapshot ?? null,
        sessionBinding: snapshot.sessionBinding ?? null,
        source: snapshot.source ?? null,
        threadId,
        threadStatus: snapshot.threadStatus ?? null,
        timeline: snapshot.timeline ?? [],
        title: snapshot.title ?? null,
        uiActionRuns: snapshot.uiActionRuns ?? [],
      };
    } catch (error: unknown) {
      return ErrorResponse.handle(
        error,
        this.loggerService,
        'getThreadSnapshot',
      );
    }
  }

  @TenantReadPolicy('mutating')
  @Get(':threadId/work-objects')
  async getWorkObjects(
    @Param('threadId') threadId: string,
    @Query('sessionId') sessionId: string,
    @CurrentUser() user: User,
  ) {
    const scope = await this.workScope(threadId, user);
    return this.workObjects.list(scope, sessionId);
  }

  @Post(':threadId/work-objects/:objectId/actions')
  @RequiredScopes(...API_KEY_CONTENT_GENERATION_SCOPES)
  async actOnWorkObject(
    @Param('threadId') threadId: string,
    @Param('objectId') objectId: string,
    @Body() body: AgentWorkObjectActionDto,
    @CurrentUser() user: User,
  ) {
    const scope = await this.workScope(threadId, user, body);
    const token = await this.workObjects.action(scope, objectId, body);
    if (token) {
      try {
        const queued = await this.agentOrchestratorService.handleThreadUiAction(
          {
            action: 'review_work_object',
            threadId,
            brandId: scope.brandId,
            expectedContextVersion: body.expectedContextVersion,
            payload: { objectId, reviewToken: token },
          },
          { organizationId: scope.organizationId, userId: scope.userId },
        );
        await this.workObjects.linkReviewExecution(
          scope,
          objectId,
          token,
          queued.executionId,
        );
      } catch (error) {
        await this.workObjects.cancelPreparedReview(scope, objectId, token);
        throw error;
      }
    }
    return this.workObjects.list(scope, body.sessionId);
  }

  private async workScope(
    threadId: string,
    user: User,
    body?: AgentWorkObjectActionDto,
  ) {
    const organizationId = this.resolveOrganizationId(user);
    const userId = await this.resolveDatabaseUserId(user);
    const prepared = await this.agentScopeContextService.prepareForTurn({
      threadId,
      organizationId,
      userId,
      isApiKey: user.isApiKey,
      apiKeyId: user.apiKeyId,
      scopes: user.scopes,
      ...(body
        ? {
            expectedContextVersion: body.expectedContextVersion,
            requestedBrandId: body.brandId,
          }
        : {}),
    });
    if (!prepared.existingScope)
      throw new UnauthorizedException('Thread scope is unavailable.');
    if (body)
      await this.agentScopeContextService.assertConsequentialBoundary(
        prepared.existingScope,
        'tool',
      );
    return {
      threadId,
      organizationId,
      userId,
      brandId: prepared.existingScope.brandId,
    };
  }

  @TenantReadPolicy('owner')
  @Get(':threadId/events')
  @ApiOperation({ summary: 'Get ordered persisted thread events' })
  async listEvents(
    @Param('threadId') threadId: string,
    @CurrentUser() user: User,
    @Res({ passthrough: true }) response: Response,
    @Query('afterSequence') afterSequence?: string,
    @Query('limit') limit?: string,
  ) {
    try {
      const organizationId = this.resolveOrganizationId(user);
      const ownerUserId = await this.resolveThreadOwnerForRead(
        user,
        organizationId,
        threadId,
      );
      // Paging is opt-in: a caller that sends no `limit` does not read the
      // has-more header, so it keeps receiving the whole log.
      const pageSize =
        limit === undefined ? undefined : resolveEventPageSize(limit);
      const events = await this.agentThreadEngineService.listEvents(
        threadId,
        organizationId,
        afterSequence ? Number.parseInt(afterSequence, 10) : undefined,
        ownerUserId,
        // One extra row says whether another page follows.
        pageSize === undefined ? undefined : pageSize + 1,
      );
      if (pageSize !== undefined) {
        response.setHeader(
          AGENT_THREAD_EVENTS_HAS_MORE_HEADER,
          String(events.length > pageSize),
        );
      }

      return events.slice(0, pageSize).map((event) => ({
        commandId: event.commandId,
        eventId: event.eventId,
        metadata: event.metadata ?? {},
        occurredAt: event.occurredAt ?? null,
        payload: event.payload ?? {},
        runId: event.runId ?? null,
        sequence: event.sequence,
        threadId,
        type: event.type,
        userId: event.userId ?? null,
      }));
    } catch (error: unknown) {
      return ErrorResponse.handle(
        error,
        this.loggerService,
        'listThreadEvents',
      );
    }
  }

  @Post(':threadId/input-requests/:requestId/responses')
  @RequiredScopes(...API_KEY_CONTENT_GENERATION_SCOPES)
  @ApiOperation({ summary: 'Resolve a pending thread input request' })
  async respondToInputRequest(
    @Param('threadId') threadId: string,
    @Param('requestId') requestId: string,
    @Body() body: AgentInputRequestResponseDto,
    @CurrentUser() user: User,
  ) {
    try {
      const organizationId = this.resolveOrganizationId(user);
      const userId = await this.resolveDatabaseUserId(user);
      const preparedScope = await this.agentScopeContextService.prepareForTurn({
        expectedContextVersion: body.expectedContextVersion,
        organizationId,
        requestedBrandId: body.brandId,
        threadId,
        userId,
        // A member with a live collaborate share answers as themselves (#9964).
        isSharedCollaborationAllowed: true,
        isApiKey: user.isApiKey,
        apiKeyId: user.apiKeyId,
        scopes: user.scopes,
      });
      const scope = preparedScope.existingScope;
      if (!scope) {
        throw new UnauthorizedException('Agent thread scope is unavailable.');
      }
      const isRecurringRequest = isRecurringWorkflowRequest(requestId);
      assertInputRequestAnswerable(scope, isRecurringRequest);
      await this.agentScopeContextService.assertConsequentialBoundary(
        scope,
        'workflow',
      );
      const inputRequest =
        await this.agentThreadEngineService.resolveInputRequest({
          answer: body.answer,
          optionIds: body.optionIds,
          brandId: scope.brandId,
          contextVersion: scope.contextVersion,
          organizationId,
          requestId,
          threadId,
          userId,
        });

      let continuation: AgentTurnAcknowledgement | null = null;
      const initiatingPrincipal = buildAgentInitiatingPrincipal({
        auth: user,
        organizationId,
        userId,
      });
      if (isRecurringRequest) {
        await this.agentOrchestratorService.resumeRecurringTaskDraftFromInput({
          answer: body.answer,
          fieldId:
            typeof inputRequest.fieldId === 'string'
              ? inputRequest.fieldId
              : undefined,
          initiatingPrincipal,
          organizationId,
          threadId,
          userId,
          scope,
        });
      } else {
        continuation = await this.agentOrchestratorService.acceptChatStream(
          {
            threadId,
            content: resolveInputContinuationContent(inputRequest, body),
            clientRequestId: `input-response:${requestId}`,
            brandId: scope.brandId,
            expectedContextVersion: scope.contextVersion,
            hostSupportsApproval: true,
          },
          {
            organizationId,
            userId,
            initiatingPrincipal,
            generationEntry: getActionOriginContext().generationEntry,
            ...resolveContinuationIdempotency(inputRequest, userId),
          },
        );
      }

      return toInputRequestResponse(inputRequest, continuation, threadId);
    } catch (error: unknown) {
      return ErrorResponse.handle(
        error,
        this.loggerService,
        'respondToThreadInputRequest',
      );
    }
  }

  @Post(':threadId/ui-actions')
  @RequiredScopes(...API_KEY_CONTENT_GENERATION_SCOPES)
  @ApiOperation({ summary: 'Execute a thread UI action' })
  async respondToUiAction(
    @Param('threadId') threadId: string,
    @Body() body: AgentThreadUiActionDto,
    @CurrentUser() user: User,
  ) {
    try {
      const organizationId = this.resolveOrganizationId(user);
      const userId = await this.resolveDatabaseUserId(user);
      // Only a thread the caller may act in is queued; an unknown or foreign
      // id is refused here instead of costing a worker run.
      await this.resolveThreadOwnerForRead(
        user,
        organizationId,
        threadId,
        'collaborate',
      );

      return await this.agentOrchestratorService.handleThreadUiAction(
        {
          action: body.action,
          brandId: body.brandId,
          expectedContextVersion: body.expectedContextVersion,
          payload: body.payload,
          threadId,
        },
        {
          apiKeyContext: user,
          initiatingPrincipal: buildAgentInitiatingPrincipal({
            auth: user,
            organizationId,
            userId,
          }),
          organizationId,
          userId,
        },
      );
    } catch (error: unknown) {
      return ErrorResponse.handle(
        error,
        this.loggerService,
        'respondToUiAction',
      );
    }
  }

  @Post(':threadId/branches')
  @RequiredScopes(...API_KEY_CONTENT_GENERATION_SCOPES)
  @ApiOperation({ summary: 'Branch an existing thread' })
  async branchThread(
    @Req() request: Request,
    @Param('threadId') threadId: string,
    @CurrentUser() user: User,
    @Body() body?: BranchAgentThreadDto,
  ) {
    try {
      const organizationId = this.resolveOrganizationId(user);
      const userId = await this.resolveDatabaseUserId(user);
      // Branching proves ownership first, so only the owner's thread is read.
      const branched = await this.agentThreadsService.branchThread(
        threadId,
        organizationId,
        userId,
        body,
      );
      await this.flushThreadMemory(threadId, organizationId, userId, 'branch');
      return serializeSingle(request, AgentThreadSerializer, branched);
    } catch (error: unknown) {
      return ErrorResponse.handle(error, this.loggerService, 'branchThread');
    }
  }

  private async flushThreadMemory(
    threadId: string,
    organizationId: string,
    userId: string,
    reason: 'archive' | 'branch',
  ): Promise<void> {
    const recentMessages = await this.agentMessagesService.getMessagesByRoom(
      threadId,
      organizationId,
      { limit: 12, page: 1 },
    );
    const summary = recentMessages
      .slice()
      .reverse()
      .filter(
        (message) => message.role === 'user' || message.role === 'assistant',
      )
      .map((message) => `${message.role}: ${message.content ?? ''}`.trim())
      .filter((line) => line.length > 0)
      .join('\n')
      .slice(0, 4000);

    if (!summary) {
      return;
    }

    await this.agentThreadEngineService.recordMemoryFlush(
      threadId,
      organizationId,
      userId,
      summary,
      ['agent-thread', reason],
    );
  }

  /** Opens a thread to its owner or a live share (#9936); returns the owner's id. */
  private async resolveThreadOwnerForRead(
    user: User,
    organizationId: string,
    threadId: string,
    need: 'collaborate' | 'view' = 'view',
  ): Promise<string> {
    const { thread } = await this.agentThreadAccessService.assertAccess(
      {
        apiKeyId: user.apiKeyId,
        isApiKey: user.isApiKey,
        organizationId,
        scopes: user.scopes,
        userId: await this.resolveDatabaseUserId(user),
      },
      threadId,
      need,
    );
    return thread.userId;
  }

  private resolveOrganizationId(user: User): string {
    const organization = user.organizationId;
    if (!organization) {
      throw new UnauthorizedException(
        'Invalid organization context. Please sign in again.',
      );
    }
    return organization;
  }

  private async resolveDatabaseUserId(user: User): Promise<string> {
    const metadataUserId = user.userId ?? user.id;
    if (metadataUserId) {
      return metadataUserId;
    }

    const userId = user.id;
    if (!userId) {
      throw new UnauthorizedException(
        'Missing user identity. Please sign in again.',
      );
    }

    const dbUser = await this.usersService.findOne({ id: userId }, []);
    if (!dbUser?.id) {
      throw new UnauthorizedException('User account not found');
    }

    return String(dbUser.id);
  }
}
