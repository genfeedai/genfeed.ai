import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { buildAgentThreadActor } from '@api/collections/agent-threads/utils/agent-thread-actor.util';
import {
  resolveAgentThreadDatabaseUserId,
  resolveAgentThreadOrganizationId,
} from '@api/collections/agent-threads/utils/agent-thread-identity.util';
import { UsersService } from '@api/collections/users/services/users.service';
import { FeatureFlag } from '@api/feature-flag/feature-flag.decorator';
import { ApiKeyReadAccess } from '@api/helpers/decorators/scopes/api-key-read-access.decorator';
import { WithoutBrandLimit } from '@api/helpers/decorators/scopes/without-brand-limit.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import { TenantReadPolicy } from '@api/helpers/interceptors/tenant-context/tenant-read-policy.decorator';
import { ErrorResponse } from '@api/helpers/utils/error-response/error-response.util';
import { AgentTurnReplyService } from '@api/services/agent-threading/services/agent-turn-reply.service';
import type { AgentTurnReply } from '@api/services/agent-threading/types/agent-turn-reply.types';
import { LoggerService } from '@libs/logger/logger.service';
import { Controller, Get, Param } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';

/** Reads back a turn its sender started, for a client that does not stream. */
@WithoutBrandLimit('own-conversation')
@ApiTags('Agent Threads')
@FeatureFlag('agent')
@Controller('agent/threads/:threadId/turns')
export class AgentTurnReplyController {
  constructor(
    private readonly replies: AgentTurnReplyService,
    private readonly usersService: UsersService,
    private readonly loggerService: LoggerService,
  ) {}

  @TenantReadPolicy('mutating')
  @Get(':runId')
  @ApiKeyReadAccess()
  @ApiOperation({ summary: 'Get the status and answer of a turn you started' })
  async getReply(
    @Param('threadId') threadId: string,
    @Param('runId') runId: string,
    @CurrentUser() user: User,
  ): Promise<AgentTurnReply> {
    try {
      const organizationId = resolveAgentThreadOrganizationId(user);
      const userId = await resolveAgentThreadDatabaseUserId(
        user,
        this.usersService,
      );
      return await this.replies.read({
        actor: buildAgentThreadActor(user, organizationId, userId),
        runId,
        threadId,
      });
    } catch (error: unknown) {
      return ErrorResponse.handle(error, this.loggerService, 'getTurnReply');
    }
  }
}
