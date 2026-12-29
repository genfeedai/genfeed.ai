import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import {
  AgentDeviceCheckInDto,
  AnswerAgentPermissionRequestDto,
  OpenAgentPermissionRequestDto,
} from '@api/collections/agent-threads/dto/agent-device.dto';
import type { AgentMember } from '@api/collections/agent-threads/interfaces/agent-device.interface';
import { AgentComputerAccessService } from '@api/collections/agent-threads/services/agent-computer-access.service';
import { AgentPermissionRequestsService } from '@api/collections/agent-threads/services/agent-permission-requests.service';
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
import type { IAgentPermissionAnswerResult } from '@genfeedai/contracts/interfaces';
import { LoggerService } from '@libs/logger/logger.service';
import {
  Body,
  Controller,
  ForbiddenException,
  HttpCode,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';

const WRITE_ROLES = [
  MemberRole.OWNER,
  MemberRole.ADMIN,
  MemberRole.CREATOR,
  MemberRole.USER,
] as const;

/**
 * Permission requests of an agent on the member's own computer (#14336). The
 * computer asks with its credential; only a person signed in can answer. An
 * API key, which that very agent may hold, cannot.
 */
@WithoutBrandLimit('own-conversation')
@ApiTags('Agent Computers')
@FeatureFlag('agent')
@Controller('agent')
@UseGuards(RolesGuard)
@RequiredScopes(...API_KEY_CONTENT_GENERATION_SCOPES)
export class AgentPermissionRequestsController {
  constructor(
    private readonly permissionRequests: AgentPermissionRequestsService,
    private readonly usersService: UsersService,
    private readonly loggerService: LoggerService,
    private readonly access: AgentComputerAccessService,
  ) {}

  @Post('devices/permission-requests')
  @HttpCode(204)
  @LocalTurnBudget()
  @RateLimit({ limit: 120, scope: 'user', windowMs: 60_000 })
  @RolesDecorator(...WRITE_ROLES)
  @ApiOperation({ summary: 'Ask the member to allow something on a computer' })
  async open(
    @Body() body: OpenAgentPermissionRequestDto,
    @CurrentUser() user: User,
  ): Promise<void> {
    try {
      const { credential, ...input } = body;
      await this.permissionRequests.open(
        { ...(await this.member(user)), credential },
        input,
      );
    } catch (error: unknown) {
      return ErrorResponse.handle(
        error,
        this.loggerService,
        'openPermissionRequest',
      );
    }
  }

  @Post('devices/permission-requests/:requestId/closures')
  @HttpCode(204)
  @LocalTurnBudget()
  @RateLimit({ limit: 120, scope: 'user', windowMs: 60_000 })
  @RolesDecorator(...WRITE_ROLES)
  @ApiOperation({ summary: 'Say that the computer no longer waits' })
  async close(
    @Param('requestId') requestId: string,
    @Body() body: AgentDeviceCheckInDto,
    @CurrentUser() user: User,
  ): Promise<void> {
    try {
      await this.permissionRequests.close(
        { ...(await this.member(user)), credential: body.credential },
        requestId,
      );
    } catch (error: unknown) {
      return ErrorResponse.handle(
        error,
        this.loggerService,
        'closePermissionRequest',
      );
    }
  }

  @Post('threads/:threadId/permission-requests/:requestId/answers')
  @HttpCode(200)
  @RateLimit({ limit: 60, scope: 'user', windowMs: 60_000 })
  @RolesDecorator(...WRITE_ROLES)
  @ApiOperation({ summary: 'Allow or decline what your computer asks' })
  async answer(
    @Param('threadId') threadId: string,
    @Param('requestId') requestId: string,
    @Body() body: AnswerAgentPermissionRequestDto,
    @CurrentUser() user: User,
  ): Promise<IAgentPermissionAnswerResult> {
    try {
      if (user.isApiKey) {
        throw new ForbiddenException(
          'Sign in to Genfeed to answer for your computer.',
        );
      }
      await this.access.requireSession(user);
      return await this.permissionRequests.answer(
        { ...(await this.member(user)), sessionId: user.sessionId },
        threadId,
        requestId,
        body.decision,
      );
    } catch (error: unknown) {
      return ErrorResponse.handle(
        error,
        this.loggerService,
        'answerPermissionRequest',
      );
    }
  }

  private async member(user: User): Promise<AgentMember> {
    return {
      apiKeyId: user.isApiKey ? user.apiKeyId : undefined,
      organizationId: resolveAgentThreadOrganizationId(user),
      userId: await resolveAgentThreadDatabaseUserId(user, this.usersService),
    };
  }
}
