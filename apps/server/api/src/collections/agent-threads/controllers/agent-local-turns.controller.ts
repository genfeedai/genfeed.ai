import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import {
  AgentLocalTurnFenceDto,
  StartAgentLocalTurnDto,
} from '@api/collections/agent-threads/dto/agent-local-turn.dto';
import { AgentTurnClaimsService } from '@api/collections/agent-threads/services/agent-turn-claims.service';
import {
  resolveAgentThreadDatabaseUserId,
  resolveAgentThreadOrganizationId,
} from '@api/collections/agent-threads/utils/agent-thread-identity.util';
import { UsersService } from '@api/collections/users/services/users.service';
import { FeatureFlag } from '@api/feature-flag/feature-flag.decorator';
import { RolesDecorator } from '@api/helpers/decorators/roles/roles.decorator';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { API_KEY_CONTENT_GENERATION_SCOPES } from '@api/helpers/utils/auth/api-key-route-scope-sets.util';
import { ErrorResponse } from '@api/helpers/utils/error-response/error-response.util';
import { RateLimit } from '@api/shared/decorators/rate-limit/rate-limit.decorator';
import { MemberRole } from '@genfeedai/contracts';
import type { IAgentLocalTurnHold } from '@genfeedai/contracts/interfaces';
import { LoggerService } from '@libs/logger/logger.service';
import { Body, Controller, Param, Post, UseGuards } from '@nestjs/common';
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
@ApiTags('Agent Threads')
@FeatureFlag('agent')
@Controller('agent/threads/:threadId/local-turns')
@UseGuards(RolesGuard)
export class AgentLocalTurnsController {
  constructor(
    private readonly claims: AgentTurnClaimsService,
    private readonly usersService: UsersService,
    private readonly loggerService: LoggerService,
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
      const { deviceId, fence } = await this.claims.startLocal({
        deviceName: body.deviceName,
        installKey: body.installKey,
        organizationId: resolveAgentThreadOrganizationId(user),
        threadId,
        turnId: body.turnId,
        userId: await resolveAgentThreadDatabaseUserId(user, this.usersService),
      });
      return { deviceId, fence };
    } catch (error: unknown) {
      return ErrorResponse.handle(error, this.loggerService, 'startLocalTurn');
    }
  }

  @Post(':turnId/renewals')
  @RolesDecorator(...WRITE_ROLES)
  @RequiredScopes(...API_KEY_CONTENT_GENERATION_SCOPES)
  @RateLimit({ limit: 120, scope: 'user', windowMs: 60_000 })
  @ApiOperation({ summary: 'Keep the hold of a running local turn' })
  async renew(
    @Param('threadId') threadId: string,
    @Param('turnId') turnId: string,
    @Body() body: AgentLocalTurnFenceDto,
    @CurrentUser() user: User,
  ): Promise<{ isHeld: boolean }> {
    try {
      return {
        isHeld: await this.claims.renew(
          await this.ownedHandle(user, threadId, turnId, body.fence),
        ),
      };
    } catch (error: unknown) {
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
        isReleased: await this.claims.release(
          await this.ownedHandle(user, threadId, turnId, body.fence),
        ),
      };
    } catch (error: unknown) {
      return ErrorResponse.handle(
        error,
        this.loggerService,
        'releaseLocalTurn',
      );
    }
  }

  private async ownedHandle(
    user: User,
    threadId: string,
    turnId: string,
    fence: number,
  ) {
    const organizationId = resolveAgentThreadOrganizationId(user);
    await this.claims.assertOwner(
      threadId,
      organizationId,
      await resolveAgentThreadDatabaseUserId(user, this.usersService),
    );
    return { fence, organizationId, threadId, turnId };
  }
}
