import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import {
  AgentLocalTurnFenceDto,
  AgentLocalTurnLiveDto,
  StartAgentLocalTurnDto,
} from '@api/collections/agent-threads/dto/agent-local-turn.dto';
import { AgentComputerAccessService } from '@api/collections/agent-threads/services/agent-computer-access.service';
import { AgentLocalTurnLiveService } from '@api/collections/agent-threads/services/agent-local-turn-live.service';
import { AgentTurnClaimsService } from '@api/collections/agent-threads/services/agent-turn-claims.service';
import {
  resolveAgentThreadDatabaseUserId,
  resolveAgentThreadOrganizationId,
} from '@api/collections/agent-threads/utils/agent-thread-identity.util';
import { UsersService } from '@api/collections/users/services/users.service';
import { FeatureFlag } from '@api/feature-flag/feature-flag.decorator';
import { RolesDecorator } from '@api/helpers/decorators/roles/roles.decorator';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { WithoutBrandLimit } from '@api/helpers/decorators/scopes/without-brand-limit.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import { DesktopKeyActsIn } from '@api/helpers/guards/api-key/desktop-key-organization.decorator';
import { LocalTurnBudget } from '@api/helpers/guards/api-key/local-turn-budget.decorator';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { API_KEY_CONTENT_GENERATION_SCOPES } from '@api/helpers/utils/auth/api-key-route-scope-sets.util';
import { ErrorResponse } from '@api/helpers/utils/error-response/error-response.util';
import { RateLimit } from '@api/shared/decorators/rate-limit/rate-limit.decorator';
import { MemberRole } from '@genfeedai/contracts';
import type {
  IAgentLocalTurnHold,
  IAgentLocalTurnState,
} from '@genfeedai/contracts/interfaces';
import { LoggerService } from '@libs/logger/logger.service';
import {
  Body,
  Controller,
  ForbiddenException,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';

/** Everyone but the read-only roles. */
const WRITE_ROLES = [
  MemberRole.OWNER,
  MemberRole.ADMIN,
  MemberRole.CREATOR,
  MemberRole.USER,
] as const;

/**
 * The hold a Genfeed Desktop turn keeps on its thread while it runs on the
 * member's computer (#14336). Only the thread's owner can start one.
 */
@WithoutBrandLimit('own-conversation')
@ApiTags('Agent Threads')
@FeatureFlag('agent')
@Controller('agent/threads/:threadId/local-turns')
@UseGuards(RolesGuard)
@DesktopKeyActsIn('thread')
export class AgentLocalTurnsController {
  constructor(
    private readonly claims: AgentTurnClaimsService,
    private readonly live: AgentLocalTurnLiveService,
    private readonly usersService: UsersService,
    private readonly loggerService: LoggerService,
    private readonly access: AgentComputerAccessService,
  ) {}

  @Post()
  @RolesDecorator(...WRITE_ROLES)
  @RequiredScopes(...API_KEY_CONTENT_GENERATION_SCOPES)
  @RateLimit({ limit: 30, scope: 'user', windowMs: 60_000 })
  @ApiOperation({ summary: 'Start a turn on this computer' })
  async start(
    @Param('threadId') threadId: string,
    @Body() body: StartAgentLocalTurnDto,
    @CurrentUser() user: User,
  ): Promise<IAgentLocalTurnHold> {
    try {
      const member = await this.member(user);
      const apiKeyId = await this.access.requireThread(member, threadId);
      const { deviceId, fence } = await this.claims.startLocal({
        ...member,
        apiKeyId,
        deviceName: body.deviceName,
        installKey: body.installKey,
        isContinuedHere: body.isContinuedHere,
        threadId,
        turnId: body.turnId,
      });
      return { deviceId, fence };
    } catch (error: unknown) {
      return ErrorResponse.handle(error, this.loggerService, 'startLocalTurn');
    }
  }

  @Post(':turnId/renewals')
  @RolesDecorator(...WRITE_ROLES)
  @LocalTurnBudget()
  @RequiredScopes(...API_KEY_CONTENT_GENERATION_SCOPES)
  @RateLimit({ limit: 120, scope: 'user', windowMs: 60_000 })
  @ApiOperation({ summary: 'Keep the hold of a running local turn' })
  async renew(
    @Param('threadId') threadId: string,
    @Param('turnId') turnId: string,
    @Body() body: AgentLocalTurnFenceDto,
    @CurrentUser() user: User,
  ): Promise<IAgentLocalTurnState> {
    try {
      const { userId: _userId, ...claim } = await this.runningTurn(
        user,
        threadId,
        turnId,
      );
      return await this.claims.renew({ ...claim, fence: body.fence });
    } catch (error: unknown) {
      // Shipped clients stop on a lost hold and retry transport errors.
      if (error instanceof ForbiddenException)
        return { isHeld: false, isStopRequested: true };
      return ErrorResponse.handle(error, this.loggerService, 'renewLocalTurn');
    }
  }

  @Post(':turnId/releases')
  @RolesDecorator(...WRITE_ROLES)
  @RequiredScopes(...API_KEY_CONTENT_GENERATION_SCOPES)
  @RateLimit({ limit: 60, scope: 'user', windowMs: 60_000 })
  @ApiOperation({ summary: 'End a local turn that has nothing to save' })
  async release(
    @Param('threadId') threadId: string,
    @Param('turnId') turnId: string,
    @Body() body: AgentLocalTurnFenceDto,
    @CurrentUser() user: User,
  ): Promise<{ isReleased: boolean }> {
    try {
      return {
        isReleased: await this.live.release({
          ...(await this.ownedTurn(user, threadId, turnId)),
          fence: body.fence,
        }),
      };
    } catch (error: unknown) {
      return ErrorResponse.handle(
        error,
        this.loggerService,
        'releaseLocalTurn',
      );
    }
  }

  @Post(':turnId/live-batches')
  @LocalTurnBudget()
  @RolesDecorator(...WRITE_ROLES)
  @RequiredScopes(...API_KEY_CONTENT_GENERATION_SCOPES)
  @RateLimit({ limit: 600, scope: 'user', windowMs: 60_000 })
  @ApiOperation({ summary: 'Show what a running local turn just did' })
  async recordLive(
    @Param('threadId') threadId: string,
    @Param('turnId') turnId: string,
    @Body() body: AgentLocalTurnLiveDto,
    @CurrentUser() user: User,
  ): Promise<IAgentLocalTurnState> {
    try {
      const { fence, ...batch } = body;
      return await this.live.record(
        { ...(await this.runningTurn(user, threadId, turnId)), fence },
        batch,
      );
    } catch (error: unknown) {
      // Shipped clients stop on a lost hold and retry transport errors.
      if (error instanceof ForbiddenException)
        return { isHeld: false, isStopRequested: true };
      return ErrorResponse.handle(error, this.loggerService, 'recordLocalTurn');
    }
  }

  /** Stop works from every client of the thread's owner, and only theirs. */
  @Post(':turnId/stops')
  @RolesDecorator(...WRITE_ROLES)
  @RequiredScopes(...API_KEY_CONTENT_GENERATION_SCOPES)
  @RateLimit({ limit: 60, scope: 'user', windowMs: 60_000 })
  @ApiOperation({ summary: 'Stop a local turn on the computer that runs it' })
  async stop(
    @Param('threadId') threadId: string,
    @Param('turnId') turnId: string,
    @CurrentUser() user: User,
  ): Promise<{ isStopping: boolean }> {
    try {
      return {
        isStopping: await this.live.stop(
          await this.ownedTurn(user, threadId, turnId),
        ),
      };
    } catch (error: unknown) {
      return ErrorResponse.handle(error, this.loggerService, 'stopLocalTurn');
    }
  }

  private async member(user: User) {
    return {
      apiKeyId: user.isApiKey ? user.apiKeyId : undefined,
      organizationId: resolveAgentThreadOrganizationId(user),
      userId: await resolveAgentThreadDatabaseUserId(user, this.usersService),
    };
  }

  private async runningTurn(user: User, threadId: string, turnId: string) {
    const member = await this.member(user);
    const apiKeyId = await this.access.requireThread(member, threadId, turnId);
    return { ...member, apiKeyId, threadId, turnId };
  }

  private async ownedTurn(user: User, threadId: string, turnId: string) {
    const organizationId = resolveAgentThreadOrganizationId(user);
    const userId = await resolveAgentThreadDatabaseUserId(
      user,
      this.usersService,
    );
    await this.claims.assertOwner(threadId, organizationId, userId);
    return { organizationId, threadId, turnId, userId };
  }
}
