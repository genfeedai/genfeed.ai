import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { AgentMessagesService } from '@api/collections/agent-messages/services/agent-messages.service';
import { AddAgentThreadMessageDto } from '@api/collections/agent-threads/dto/add-agent-thread-message.dto';
import { AppendExternalAgentTurnDto } from '@api/collections/agent-threads/dto/append-external-agent-turn.dto';
import { AgentLocalTurnCardsService } from '@api/collections/agent-threads/services/agent-local-turn-cards.service';
import { AgentLocalTurnLiveService } from '@api/collections/agent-threads/services/agent-local-turn-live.service';
import { AgentThreadAccessService } from '@api/collections/agent-threads/services/agent-thread-access.service';
import { AgentThreadMentionsService } from '@api/collections/agent-threads/services/agent-thread-mentions.service';
import { AgentThreadsService } from '@api/collections/agent-threads/services/agent-threads.service';
import { AgentTurnClaimsService } from '@api/collections/agent-threads/services/agent-turn-claims.service';
import { buildAgentThreadActor } from '@api/collections/agent-threads/utils/agent-thread-actor.util';
import { withAgentThreadConfigFields } from '@api/collections/agent-threads/utils/agent-thread-config-fields.util';
import {
  resolveAgentThreadDatabaseUserId,
  resolveAgentThreadOrganizationId,
} from '@api/collections/agent-threads/utils/agent-thread-identity.util';
import { TeammateMentionsService } from '@api/collections/mentions/services/teammate-mentions.service';
import { UsersService } from '@api/collections/users/services/users.service';
import { FeatureFlag } from '@api/feature-flag/feature-flag.decorator';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { WithoutBrandLimit } from '@api/helpers/decorators/scopes/without-brand-limit.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import { DesktopKeyActsIn } from '@api/helpers/guards/api-key/desktop-key-organization.decorator';
import { API_KEY_CONTENT_GENERATION_SCOPES } from '@api/helpers/utils/auth/api-key-route-scope-sets.util';
import { ErrorResponse } from '@api/helpers/utils/error-response/error-response.util';
import { serializeSingle } from '@api/helpers/utils/response/response.util';
import { scopedWhere } from '@api/index';
import { RateLimit } from '@api/shared/decorators/rate-limit/rate-limit.decorator';
import {
  AgentMessageRole,
  AgentThreadAccessLevel,
  AgentThreadStatus,
} from '@genfeedai/contracts';
import {
  AgentThreadSerializer,
  ThreadMessageSerializer,
} from '@genfeedai/serializers';
import { readRecordOrNull } from '@genfeedai/utils/data/extract.util';
import { LoggerService } from '@libs/logger/logger.service';
import {
  BadRequestException,
  Body,
  Controller,
  Param,
  Post,
  Req,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';

/** Writes to a thread: a message from the user, or a turn run on their own CLI. */
@WithoutBrandLimit('own-conversation')
@ApiTags('Agent Threads')
@FeatureFlag('agent')
@Controller('agent/threads/:threadId')
export class AgentThreadTurnsController {
  constructor(
    private readonly agentThreadsService: AgentThreadsService,
    private readonly agentThreadAccessService: AgentThreadAccessService,
    private readonly agentThreadMentionsService: AgentThreadMentionsService,
    private readonly teammateMentionsService: TeammateMentionsService,
    private readonly agentMessagesService: AgentMessagesService,
    private readonly usersService: UsersService,
    private readonly loggerService: LoggerService,
    private readonly localTurnCards: AgentLocalTurnCardsService,
    private readonly claims: AgentTurnClaimsService,
    private readonly localTurnLive: AgentLocalTurnLiveService,
  ) {}

  @Post('messages')
  @RequiredScopes(...API_KEY_CONTENT_GENERATION_SCOPES)
  @RateLimit({ limit: 30, scope: 'user', windowMs: 60_000 })
  @ApiOperation({ summary: 'Add a message to a thread' })
  async addMessage(
    @Req() req: Request,
    @Param('threadId') threadId: string,
    @Body() body: AddAgentThreadMessageDto,
    @CurrentUser() user: User,
  ) {
    try {
      const organizationId = resolveAgentThreadOrganizationId(user);
      const dbUserId = await resolveAgentThreadDatabaseUserId(
        user,
        this.usersService,
      );
      const actor = buildAgentThreadActor(user, organizationId, dbUserId);
      const access = await this.agentThreadAccessService.assertAccess(
        actor,
        threadId,
        'collaborate',
      );
      const thread = await this.agentThreadsService.findOne(
        scopedWhere(organizationId, {
          id: threadId,
          isDeleted: false,
        }),
      );
      const status = String(
        (thread as { status?: string | null } | null)?.status ?? '',
      ).toLowerCase();
      if (status === AgentThreadStatus.ARCHIVED || status === 'archived') {
        throw new BadRequestException(
          'This thread is archived. Unarchive it before sending messages or running actions.',
        );
      }
      // Checked before anything is written: a refused mention saves nothing.
      const mentionedUserIds = await this.agentThreadMentionsService.prepare(
        actor,
        access,
        body,
      );
      const message = await this.agentMessagesService.addMessage({
        content: body.content,
        ...(mentionedUserIds.length > 0 ? { mentionedUserIds } : {}),
        organizationId,
        // A collaborator writes as the user; only the owner may set a role.
        role:
          access.accessLevel === AgentThreadAccessLevel.OWNER
            ? (body.role as AgentMessageRole) || AgentMessageRole.USER
            : AgentMessageRole.USER,
        room: threadId,
        userId: dbUserId,
      });

      this.agentThreadMentionsService.announce(
        actor,
        access,
        message,
        String(
          (thread as { title?: string | null } | null)?.title ?? 'a thread',
        ),
        mentionedUserIds,
      );

      const [withMentions] = await this.teammateMentionsService.attachMentions(
        organizationId,
        [message],
      );
      return serializeSingle(req, ThreadMessageSerializer, withMentions);
    } catch (error: unknown) {
      return ErrorResponse.handle(error, this.loggerService, 'addMessage');
    }
  }

  @Post('external-turns')
  @DesktopKeyActsIn('thread')
  @RequiredScopes(...API_KEY_CONTENT_GENERATION_SCOPES)
  @RateLimit({ limit: 30, scope: 'user', windowMs: 60_000 })
  @ApiOperation({
    summary:
      "Append a turn that ran on the user's own Claude Code / Codex CLI subscription (never billed in Genfeed credits)",
  })
  async appendExternalTurn(
    @Req() req: Request,
    @Param('threadId') threadId: string,
    @Body() body: AppendExternalAgentTurnDto,
    @CurrentUser() user: User,
  ) {
    try {
      const organizationId = resolveAgentThreadOrganizationId(user);
      const userId = await resolveAgentThreadDatabaseUserId(
        user,
        this.usersService,
      );
      const keptCards = body.turnId
        ? await this.localTurnCards.list(threadId, body.turnId)
        : [];
      const hold =
        body.turnId && body.fence
          ? {
              fence: body.fence,
              organizationId,
              threadId,
              turnId: body.turnId,
            }
          : null;
      const { assistantMessage, thread } =
        await this.agentThreadsService.appendExternalTurn(
          threadId,
          organizationId,
          userId,
          body,
          keptCards,
          ...(hold
            ? [
                (data: Parameters<AgentTurnClaimsService['finishLocal']>[1]) =>
                  this.claims.finishLocal(hold, data),
              ]
            : []),
        );
      if (body.turnId && keptCards.length > 0) {
        await this.localTurnCards.clear(threadId, body.turnId);
      }
      if (hold) {
        await this.localTurnLive.finish(
          { threadId, turnId: hold.turnId, userId },
          body,
          {
            content: String(assistantMessage.content ?? ''),
            metadata: readRecordOrNull(assistantMessage.metadata) ?? {},
          },
        );
      }

      return serializeSingle(
        req,
        AgentThreadSerializer,
        withAgentThreadConfigFields(thread),
      );
    } catch (error: unknown) {
      return ErrorResponse.handle(
        error,
        this.loggerService,
        'appendExternalTurn',
      );
    }
  }
}
