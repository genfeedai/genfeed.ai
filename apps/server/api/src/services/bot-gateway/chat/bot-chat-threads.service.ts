import { buildAgentTurnIdempotencyKey } from '@api/services/agent-orchestrator/agent-turn-acceptance.service';
import type { BotAccountOwner } from '@api/services/bot-account-links/interfaces/bot-account-link.interface';
import type { BotChatThread } from '@api/services/bot-gateway/chat/bot-chat.types';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { scopedWhere } from '@api/tenancy/scoped-where';
import { AgentThreadStatus } from '@genfeedai/contracts';
import { createOrganizationAppRoute } from '@genfeedai/contracts/constants';
import type { IBotReplyLink } from '@genfeedai/contracts/interfaces';
import { ConfigService } from '@libs/config/config.service';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

const TRAILING_SLASHES_PATTERN = /\/+$/;

/** The agent conversations a linked chat reads and points to. */
@Traced()
@Injectable()
export class BotChatThreadsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly configService: ConfigService,
  ) {}

  /** The person's own thread, when it can still take a message. */
  async find(
    owner: BotAccountOwner,
    threadId: string,
  ): Promise<BotChatThread | null> {
    const thread = await this.prisma.agentThread.findFirst({
      select: { contextVersion: true, status: true },
      where: scopedWhere(owner.organizationId, {
        id: threadId,
        isDeleted: false,
        userId: owner.userId,
      }),
    });
    if (!thread || thread.status === AgentThreadStatus.ARCHIVED) return null;
    return { contextVersion: thread.contextVersion };
  }

  /** The thread a turn already runs in, or undefined when it never started. */
  async findStartedTurn(
    owner: BotAccountOwner,
    clientRequestId: string,
  ): Promise<{ threadId?: string } | undefined> {
    const execution = await this.prisma.workflowExecution.findFirst({
      select: { threadId: true },
      where: scopedWhere(owner.organizationId, {
        idempotencyKey: buildAgentTurnIdempotencyKey(
          owner.organizationId,
          owner.userId,
          clientRequestId,
        ),
      }),
    });
    if (!execution) return undefined;
    return execution.threadId ? { threadId: execution.threadId } : {};
  }

  /** The same conversation in the web app. */
  async link(
    organizationId: string,
    threadId: string,
  ): Promise<IBotReplyLink | undefined> {
    const appUrl = this.configService
      .get('GENFEEDAI_APP_URL')
      ?.replace(TRAILING_SLASHES_PATTERN, '');
    if (!appUrl) return undefined;
    const organization = await this.prisma.organization.findFirst({
      select: { slug: true },
      where: { id: organizationId, isDeleted: false },
    });
    if (!organization?.slug) return undefined;
    return {
      label: 'Open in Genfeed',
      url: `${appUrl}${createOrganizationAppRoute(organization.slug, `/agent/${threadId}`)}`,
    };
  }
}
