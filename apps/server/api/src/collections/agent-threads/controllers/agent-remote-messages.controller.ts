import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { SendAgentRemoteMessageDto } from '@api/collections/agent-threads/dto/agent-device.dto';
import type { AgentMember } from '@api/collections/agent-threads/interfaces/agent-device.interface';
import { AgentComputerAccessService } from '@api/collections/agent-threads/services/agent-computer-access.service';
import { AgentRemoteMessagesService } from '@api/collections/agent-threads/services/agent-remote-messages.service';
import { resolveAgentThreadReadOrganizationId } from '@api/collections/agent-threads/utils/agent-thread-actor.util';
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
import { LocalTurnBudget } from '@api/helpers/guards/api-key/local-turn-budget.decorator';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { API_KEY_CONTENT_GENERATION_SCOPES } from '@api/helpers/utils/auth/api-key-route-scope-sets.util';
import { ErrorResponse } from '@api/helpers/utils/error-response/error-response.util';
import { RateLimit } from '@api/shared/decorators/rate-limit/rate-limit.decorator';
import { MemberRole } from '@genfeedai/contracts';
import type {
  IAgentRemoteMessageState,
  IAgentThreadComputer,
} from '@genfeedai/contracts/interfaces';
import { LoggerService } from '@libs/logger/logger.service';
import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  Param,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';

const WRITE_ROLES = [
  MemberRole.OWNER,
  MemberRole.ADMIN,
  MemberRole.CREATOR,
  MemberRole.USER,
] as const;

/**
 * Messages to the computer a thread runs on (#14336). Only the thread's owner
 * reaches these, and only a person signed in can send: an API key, which an
 * agent or a script may hold, cannot start work on a computer.
 */
@WithoutBrandLimit('own-conversation')
@ApiTags('Agent Threads')
@FeatureFlag('agent')
@Controller('agent/threads/:threadId')
@UseGuards(RolesGuard)
@RequiredScopes(...API_KEY_CONTENT_GENERATION_SCOPES)
export class AgentRemoteMessagesController {
  constructor(
    private readonly remoteMessages: AgentRemoteMessagesService,
    private readonly usersService: UsersService,
    private readonly loggerService: LoggerService,
    private readonly access: AgentComputerAccessService,
  ) {}

  @Get('computer')
  @ApiOperation({ summary: 'The computer your thread runs on' })
  async getComputer(
    @Req() req: Request,
    @Param('threadId') threadId: string,
    @CurrentUser() user: User,
  ): Promise<IAgentThreadComputer> {
    try {
      return await this.remoteMessages.getComputer(
        { ...(await this.member(user, req)), sessionId: user.sessionId },
        threadId,
      );
    } catch (error: unknown) {
      return ErrorResponse.handle(
        error,
        this.loggerService,
        'getThreadComputer',
      );
    }
  }

  @Post('remote-messages')
  @RateLimit({ limit: 30, scope: 'user', windowMs: 60_000 })
  @RolesDecorator(...WRITE_ROLES)
  @ApiOperation({ summary: 'Send a message to the computer of your thread' })
  async send(
    @Param('threadId') threadId: string,
    @Body() body: SendAgentRemoteMessageDto,
    @CurrentUser() user: User,
  ): Promise<IAgentRemoteMessageState> {
    try {
      if (user.isApiKey) {
        throw new ForbiddenException(
          'Sign in to Genfeed to send a message to your computer.',
        );
      }
      await this.access.requireSession(user);
      return await this.remoteMessages.send(
        await this.member(user),
        threadId,
        body,
      );
    } catch (error: unknown) {
      return ErrorResponse.handle(
        error,
        this.loggerService,
        'sendRemoteMessage',
      );
    }
  }

  @Get('remote-messages/:turnId')
  @ApiOperation({ summary: 'Whether the computer started your message' })
  async getState(
    @Req() req: Request,
    @Param('threadId') threadId: string,
    @Param('turnId') turnId: string,
    @CurrentUser() user: User,
  ): Promise<IAgentRemoteMessageState> {
    try {
      return await this.remoteMessages.getState(
        await this.member(user, req),
        threadId,
        turnId,
      );
    } catch (error: unknown) {
      return ErrorResponse.handle(
        error,
        this.loggerService,
        'getRemoteMessage',
      );
    }
  }

  @Post('remote-messages/:turnId/refusals')
  @HttpCode(204)
  @LocalTurnBudget()
  @RateLimit({ limit: 60, scope: 'user', windowMs: 60_000 })
  @RolesDecorator(...WRITE_ROLES)
  @ApiOperation({ summary: 'Say that the computer could not start a message' })
  async refuse(
    @Param('threadId') threadId: string,
    @Param('turnId') turnId: string,
    @CurrentUser() user: User,
  ): Promise<void> {
    try {
      await this.remoteMessages.refuse(
        await this.member(user),
        threadId,
        turnId,
      );
    } catch (error: unknown) {
      return ErrorResponse.handle(
        error,
        this.loggerService,
        'refuseRemoteMessage',
      );
    }
  }

  /** Reads pass their request: a superadmin may name another organization. */
  private async member(user: User, read?: Request): Promise<AgentMember> {
    return {
      organizationId: read
        ? resolveAgentThreadReadOrganizationId(read, user)
        : resolveAgentThreadOrganizationId(user),
      userId: await resolveAgentThreadDatabaseUserId(user, this.usersService),
    };
  }
}
