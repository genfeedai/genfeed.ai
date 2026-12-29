import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { CreateAgentTransferDto } from '@api/collections/agent-transfers/dto/create-agent-transfer.dto';
import { AgentTransfersService } from '@api/collections/agent-transfers/services/agent-transfers.service';
import { FeatureFlag } from '@api/feature-flag/feature-flag.decorator';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { WithoutBrandLimit } from '@api/helpers/decorators/scopes/without-brand-limit.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import { TenantReadPolicy } from '@api/helpers/interceptors/tenant-context/tenant-read-policy.decorator';
import { ErrorResponse } from '@api/helpers/utils/error-response/error-response.util';
import {
  serializeCollection,
  serializeSingle,
} from '@api/helpers/utils/response/response.util';
import { buildAgentInitiatingPrincipal } from '@api/services/agent-orchestrator/utils/agent-initiating-principal.util';
import { RateLimit } from '@api/shared/decorators/rate-limit/rate-limit.decorator';
import { ApiKeyScope } from '@genfeedai/contracts';
import {
  AgentThreadSerializer,
  AgentTransferSerializer,
} from '@genfeedai/serializers';
import { LoggerService } from '@libs/logger/logger.service';
import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  Query,
  Req,
  UnauthorizedException,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';

@WithoutBrandLimit('own-conversation')
@ApiTags('Agent Transfers')
@FeatureFlag('agent')
@Controller('agent/transfers')
export class AgentTransfersController {
  constructor(
    private readonly agentTransfersService: AgentTransfersService,
    private readonly loggerService: LoggerService,
  ) {}

  @TenantReadPolicy('owner')
  @Get('conversations')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @ApiOperation({ summary: 'Discover authorized destination conversations' })
  async discoverConversations(
    @Req() req: Request,
    @CurrentUser() user: User,
    @Query('sourceThreadId') sourceThreadId: string,
    @Query('q') query?: string,
    @Query('limit') limit?: string,
  ) {
    try {
      const docs = await this.agentTransfersService.discoverConversations(
        this.actor(user),
        sourceThreadId,
        query,
        limit ? Number.parseInt(limit, 10) : undefined,
      );
      return serializeCollection(req, AgentThreadSerializer, { docs });
    } catch (error: unknown) {
      return ErrorResponse.handle(
        error,
        this.loggerService,
        'discoverAgentTransferConversations',
      );
    }
  }

  @TenantReadPolicy('owner')
  @Get()
  @RequiredScopes(ApiKeyScope.ADMIN)
  @ApiOperation({ summary: 'List transfers for an authorized conversation' })
  async list(
    @Req() req: Request,
    @CurrentUser() user: User,
    @Query('threadId') threadId: string,
  ) {
    try {
      const actor = this.actor(user);
      const docs = await this.agentTransfersService.listForThread(
        actor,
        threadId,
      );
      return serializeCollection(req, AgentTransferSerializer, {
        docs: docs.map((doc) => this.presentTransfer(doc, actor.userId)),
      });
    } catch (error: unknown) {
      return ErrorResponse.handle(
        error,
        this.loggerService,
        'listAgentTransfers',
      );
    }
  }

  @TenantReadPolicy('owner')
  @Get(':id')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @ApiOperation({ summary: 'Get one authorized transfer' })
  async getOne(
    @Req() req: Request,
    @CurrentUser() user: User,
    @Param('id') id: string,
  ) {
    try {
      const actor = this.actor(user);
      const transfer = await this.agentTransfersService.findOne(actor, id);
      return serializeSingle(
        req,
        AgentTransferSerializer,
        this.presentTransfer(transfer, actor.userId),
      );
    } catch (error: unknown) {
      return ErrorResponse.handle(
        error,
        this.loggerService,
        'getAgentTransfer',
      );
    }
  }

  @Post()
  @RequiredScopes(ApiKeyScope.ADMIN)
  @RateLimit({ limit: 30, scope: 'user', windowMs: 60_000 })
  @ApiOperation({ summary: 'Send or explicitly send-and-run a transfer' })
  async create(
    @Req() req: Request,
    @Body() body: CreateAgentTransferDto,
    @CurrentUser() user: User,
  ) {
    try {
      const actor = this.accepter(user);
      const transfer = await this.agentTransfersService.create(body, actor);
      return serializeSingle(
        req,
        AgentTransferSerializer,
        this.presentTransfer(transfer, actor.userId),
      );
    } catch (error: unknown) {
      return ErrorResponse.handle(
        error,
        this.loggerService,
        'createAgentTransfer',
      );
    }
  }

  @Post(':id/retry')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @RateLimit({ limit: 10, scope: 'user', windowMs: 60_000 })
  @ApiOperation({ summary: 'Retry a failed send-and-run transfer' })
  async retry(
    @Req() req: Request,
    @CurrentUser() user: User,
    @Param('id') id: string,
  ) {
    try {
      const actor = this.accepter(user);
      const transfer = await this.agentTransfersService.retry(id, actor);
      return serializeSingle(
        req,
        AgentTransferSerializer,
        this.presentTransfer(transfer, actor.userId),
      );
    } catch (error: unknown) {
      return ErrorResponse.handle(
        error,
        this.loggerService,
        'retryAgentTransfer',
      );
    }
  }

  @Post(':id/accept')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @RateLimit({ limit: 10, scope: 'user', windowMs: 60_000 })
  @ApiOperation({
    summary: 'Accept a hand-off to your agent; it runs with your authority',
  })
  async accept(
    @Req() req: Request,
    @CurrentUser() user: User,
    @Param('id') id: string,
  ) {
    try {
      const actor = this.accepter(user);
      const transfer = await this.agentTransfersService.accept(id, actor);
      return serializeSingle(
        req,
        AgentTransferSerializer,
        this.presentTransfer(transfer, actor.userId),
      );
    } catch (error: unknown) {
      return ErrorResponse.handle(
        error,
        this.loggerService,
        'acceptAgentTransfer',
      );
    }
  }

  @Post(':id/decline')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @RateLimit({ limit: 10, scope: 'user', windowMs: 60_000 })
  @ApiOperation({ summary: 'Decline a hand-off to your agent' })
  async decline(
    @Req() req: Request,
    @CurrentUser() user: User,
    @Param('id') id: string,
  ) {
    try {
      const actor = this.actor(user);
      const transfer = await this.agentTransfersService.decline(id, actor);
      return serializeSingle(
        req,
        AgentTransferSerializer,
        this.presentTransfer(transfer, actor.userId),
      );
    } catch (error: unknown) {
      return ErrorResponse.handle(
        error,
        this.loggerService,
        'declineAgentTransfer',
      );
    }
  }

  private actor(user: User) {
    if (!user.organizationId || !(user.userId ?? user.id)) {
      throw new UnauthorizedException(
        'Invalid user or organization context. Please sign in again.',
      );
    }
    return {
      organizationId: user.organizationId,
      userId: user.userId ?? user.id,
    };
  }

  /**
   * The actor of an endpoint that accepts a transfer into a run. It carries the
   * authenticated principal of the accepting user or API key, so the turn it
   * queues binds schedules to them. It comes from the guard-authenticated user
   * only; the request body has no field that can supply or override it.
   */
  private accepter(user: User) {
    const actor = this.actor(user);
    return {
      ...actor,
      initiatingPrincipal: buildAgentInitiatingPrincipal({
        auth: user,
        organizationId: actor.organizationId,
        userId: actor.userId,
      }),
    };
  }

  /**
   * The transfer as `viewerUserId` may see it. A teammate who received a
   * hand-off cannot open the sender's conversation, so its title stays out of
   * what they are sent.
   */
  private readonly presentTransfer = (value: unknown, viewerUserId: string) => {
    const transfer = value as Record<string, unknown>;
    const isReceivedHandoff =
      transfer.destinationUserId === viewerUserId &&
      transfer.userId !== viewerUserId;
    const sourceThread = transfer.sourceThread as
      | { title?: string | null }
      | undefined;
    const destinationThread = transfer.destinationThread as
      | { title?: string | null }
      | undefined;
    return {
      ...transfer,
      destinationThreadTitle: destinationThread?.title ?? null,
      sourceThreadTitle: isReceivedHandoff
        ? null
        : (sourceThread?.title ?? null),
    };
  };
}
