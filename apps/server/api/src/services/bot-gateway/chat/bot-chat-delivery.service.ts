import { classifyMediaOutput } from '@api/collections/agent-transfers/services/agent-transfer-settlement.util';
import {
  GENERATION_OUTPUT_TERMINAL_EVENT,
  type GenerationOutputTerminalEvent,
} from '@api/collections/credits/constants/generation-output-events.constants';
import { markdownToPlainText } from '@api/collections/newsletter-sends/utils/newsletter-email-template.util';
import {
  AGENT_RUN_REPLY_EVENT,
  type AgentRunReplyEvent,
} from '@api/services/agent-orchestrator/constants/agent-run-reply-event.constant';
import { BotAccountLinksService } from '@api/services/bot-account-links/bot-account-links.service';
import type {
  BotChatCard,
  BotChatRun,
} from '@api/services/bot-gateway/chat/bot-chat.types';
import { BotChatButtonsService } from '@api/services/bot-gateway/chat/bot-chat-buttons.service';
import {
  buildBotChatCard,
  buildBotChatQuestion,
} from '@api/services/bot-gateway/chat/bot-chat-card.util';
import {
  BOT_CHAT_REQUEST_ID_START,
  parseBotChatRequestId,
} from '@api/services/bot-gateway/chat/bot-chat-request-id.util';
import { BotChatThreadsService } from '@api/services/bot-gateway/chat/bot-chat-threads.service';
import { BotChatTransportsService } from '@api/services/bot-gateway/chat/bot-chat-transports.service';
import { CacheService } from '@api/services/cache/cache.service';
import { AuthorizedMediaUrlService } from '@api/services/media-urls/authorized-media-url.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { scopedWhere } from '@api/tenancy/scoped-where';
import { IngredientCategory } from '@genfeedai/contracts';
import { readRecordCopy } from '@genfeedai/utils/data/extract.util';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';

const DELIVERED_TTL_SECONDS = 24 * 60 * 60;
const MEDIA_KINDS: ReadonlyMap<string, 'photo' | 'video'> = new Map([
  [IngredientCategory.IMAGE, 'photo'],
  [IngredientCategory.VIDEO, 'video'],
]);

/**
 * Brings what an agent run says, and the media it makes, back to the chat app
 * the person wrote from. Runs started anywhere else are left alone. The thread
 * in the web app keeps everything, so a message that cannot be sent is only
 * logged.
 */
@Traced()
@Injectable()
export class BotChatDeliveryService {
  private readonly context = { service: BotChatDeliveryService.name };

  constructor(
    private readonly prisma: PrismaService,
    private readonly accountLinks: BotAccountLinksService,
    private readonly buttons: BotChatButtonsService,
    private readonly threads: BotChatThreadsService,
    private readonly transports: BotChatTransportsService,
    private readonly mediaUrls: AuthorizedMediaUrlService,
    private readonly cacheService: CacheService,
    private readonly logger: LoggerService,
  ) {}

  @OnEvent(AGENT_RUN_REPLY_EVENT, { async: true })
  async handleRunReply(event: AgentRunReplyEvent): Promise<void> {
    try {
      const chat = await this.findChat(event.organizationId, event.runId);
      if (!chat || chat.link.userId !== event.userId) return;
      // A question is also published as the run's final text: say it once.
      if (!(await this.claim(`reply:${event.runId}`))) return;
      await this.sendReply(chat, event);
    } catch (error: unknown) {
      this.logger.error('An agent reply did not reach the chat', {
        ...this.context,
        error,
        organizationId: event.organizationId,
        runId: event.runId,
      });
    }
  }

  @OnEvent(GENERATION_OUTPUT_TERMINAL_EVENT, { async: true })
  async handleOutputTerminal(
    event: GenerationOutputTerminalEvent,
  ): Promise<void> {
    // An expired hold proves nothing: the render can still land.
    if (event.outcome === 'expired') return;
    try {
      const ingredient = await this.findIngredient(
        event.organizationId,
        event.ingredientId,
      );
      if (!ingredient?.workflowExecutionId) return;
      const chat = await this.findChat(
        event.organizationId,
        ingredient.workflowExecutionId,
      );
      if (!chat) return;
      const outcome = classifyMediaOutput({
        ingredientStatus: ingredient.status,
        signal: event.outcome,
      });
      if (outcome === 'done') {
        await this.sendMedia(chat, ingredient);
        return;
      }
      const kind = MEDIA_KINDS.get(ingredient.category);
      if (
        outcome === 'failed' &&
        kind &&
        (await this.claim(`media:${ingredient.id}`))
      ) {
        await chat.transport.sendText(
          chat.remoteUserId,
          `I could not finish this ${kind === 'photo' ? 'image' : 'video'}.`,
          { link: await this.webLink(chat) },
        );
      }
    } catch (error: unknown) {
      this.logger.error('Finished media did not reach the chat', {
        ...this.context,
        error,
        ingredientId: event.ingredientId,
        organizationId: event.organizationId,
      });
    }
  }

  private async sendReply(
    chat: BotChatRun,
    event: AgentRunReplyEvent,
  ): Promise<void> {
    switch (event.kind) {
      case 'asked':
        await this.sendCard(chat, event.threadId, buildBotChatQuestion(event));
        return;
      case 'failed':
        await chat.transport.sendText(
          chat.remoteUserId,
          `I could not finish this. ${event.error}`,
          {
            link: await this.threads.link(event.organizationId, event.threadId),
          },
        );
        return;
      case 'answered': {
        const text = markdownToPlainText(event.content);
        if (text) await chat.transport.sendText(chat.remoteUserId, text);
        for (const action of event.uiActions) {
          const card = buildBotChatCard(action);
          if (card) await this.sendCard(chat, event.threadId, card);
        }
      }
    }
  }

  private async sendCard(
    chat: BotChatRun,
    threadId: string,
    card: BotChatCard,
  ): Promise<void> {
    if (card.mediaId) {
      const ingredient = await this.findIngredient(
        chat.link.organizationId,
        card.mediaId,
      );
      if (
        ingredient &&
        classifyMediaOutput({ ingredientStatus: ingredient.status }) === 'done'
      ) {
        await this.sendMedia(chat, ingredient);
      }
    }
    if (!card.text) return;

    const thread =
      card.actions.length > 0
        ? await this.threads.find(chat.link, threadId)
        : null;
    const buttons = thread
      ? await this.buttons.save({
          actions: card.actions,
          contextVersion: thread.contextVersion,
          linkId: chat.link.linkId,
          organizationId: chat.link.organizationId,
          threadId,
          userId: chat.link.userId,
          ...(card.validUntil ? { validUntil: card.validUntil } : {}),
        })
      : [];
    await chat.transport.sendText(chat.remoteUserId, card.text, {
      buttons,
      link: await this.threads.link(chat.link.organizationId, threadId),
    });
  }

  private async sendMedia(
    chat: BotChatRun,
    ingredient: { category: string; id: string },
  ): Promise<void> {
    const kind = MEDIA_KINDS.get(ingredient.category);
    if (!kind || !(await this.claim(`media:${ingredient.id}`))) return;
    const link = await this.webLink(chat);
    try {
      const urls = await this.mediaUrls.issueServerPublish(
        chat.link.organizationId,
        [ingredient.id],
      );
      const url = urls.get(ingredient.id);
      if (!url) throw new Error('The finished file has no address');
      await chat.transport.sendMedia(chat.remoteUserId, { kind, url });
    } catch (error: unknown) {
      // Chat apps refuse large files; the person still learns it is ready.
      this.logger.warn('A finished file could not be sent to the chat', {
        ...this.context,
        error,
        ingredientId: ingredient.id,
      });
      await chat.transport.sendText(
        chat.remoteUserId,
        `Your ${kind === 'photo' ? 'image' : 'video'} is ready in Genfeed.`,
        { link },
      );
    }
  }

  /**
   * The request id alone proves nothing, because a client can choose it: the
   * chat account must still be linked to the person who started the run.
   */
  private async findChat(
    organizationId: string,
    runId: string,
  ): Promise<BotChatRun | null> {
    const execution = await this.prisma.workflowExecution.findFirst({
      select: { result: true, threadId: true, userId: true },
      // Runs from the web app are most of them: leave their results unread.
      where: scopedWhere(organizationId, {
        id: runId,
        result: {
          path: ['metadata', 'clientRequestId'],
          string_starts_with: BOT_CHAT_REQUEST_ID_START,
        },
      }),
    });
    if (!execution) return null;
    const metadata = readRecordCopy(readRecordCopy(execution.result).metadata);
    const address = parseBotChatRequestId(metadata.clientRequestId);
    if (!address) return null;
    const transport = this.transports.get(address.platform);
    if (!transport) return null;
    const link = await this.accountLinks.resolve(
      address.platform,
      address.remoteUserId,
    );
    if (
      link?.organizationId !== organizationId ||
      link.userId !== execution.userId
    ) {
      return null;
    }
    return {
      link,
      remoteUserId: address.remoteUserId,
      ...(execution.threadId ? { threadId: execution.threadId } : {}),
      transport,
    };
  }

  private findIngredient(organizationId: string, ingredientId: string) {
    return this.prisma.ingredient.findFirst({
      select: {
        category: true,
        id: true,
        status: true,
        workflowExecutionId: true,
      },
      where: scopedWhere(organizationId, {
        id: ingredientId,
        isDeleted: false,
      }),
    });
  }

  private webLink(chat: BotChatRun) {
    return chat.threadId
      ? this.threads.link(chat.link.organizationId, chat.threadId)
      : undefined;
  }

  /** Two workers can hear the same event; without Redis a repeat is better. */
  private async claim(key: string): Promise<boolean> {
    const claim = await this.cacheService.claimOnce(
      `bot-chat:${key}`,
      DELIVERED_TTL_SECONDS,
    );
    return claim !== 'duplicate';
  }
}
