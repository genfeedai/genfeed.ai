import { AgentOrchestratorService } from '@api/services/agent-orchestrator/agent-orchestrator.service';
import { AgentTurnAcceptanceService } from '@api/services/agent-orchestrator/agent-turn-acceptance.service';
import type { AgentChatContext } from '@api/services/agent-orchestrator/interfaces/agent-chat.interface';
import { buildAgentInitiatingPrincipal } from '@api/services/agent-orchestrator/utils/agent-initiating-principal.util';
import { BotAccountLinksService } from '@api/services/bot-account-links/bot-account-links.service';
import type {
  BotAccountOwner,
  ResolvedBotAccountLink,
} from '@api/services/bot-account-links/interfaces/bot-account-link.interface';
import { buildBotConnectResponse } from '@api/services/bot-gateway/bot-connect-response.util';
import type {
  BotChatCardAction,
  BotChatMessage,
  BotChatNotice,
  BotChatPendingCard,
  BotChatPress,
  BotChatTransport,
} from '@api/services/bot-gateway/chat/bot-chat.types';
import { BotChatAnswersService } from '@api/services/bot-gateway/chat/bot-chat-answers.service';
import { BotChatButtonsService } from '@api/services/bot-gateway/chat/bot-chat-buttons.service';
import { readRefusalReason } from '@api/services/bot-gateway/chat/bot-chat-error.util';
import { buildBotChatRequestId } from '@api/services/bot-gateway/chat/bot-chat-request-id.util';
import { BotChatThreadsService } from '@api/services/bot-gateway/chat/bot-chat-threads.service';
import { BotChatTransportsService } from '@api/services/bot-gateway/chat/bot-chat-transports.service';
import { CacheService } from '@api/services/cache/cache.service';
import {
  GenerationEntryAttribution,
  GenerationEntryChannel,
} from '@genfeedai/contracts/interfaces/content/generation-entry.interface';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { Injectable, ServiceUnavailableException } from '@nestjs/common';

const OPENING_LOCK_SECONDS = 30;
const TEXT_ONLY = 'I can only read text messages here for now.';
const DEAD_BUTTON: BotChatNotice = {
  isOnlyReply: true,
  text: 'This button no longer works. Write to me to go on.',
};
const PRESS_FAILED: BotChatNotice = {
  isOnlyReply: true,
  text: 'Something went wrong. Please press the button again.',
};
/** Chat apps' business rules ask for a way to reach a person; it needs no account. */
const HELP_REQUEST = /^\/?(help|support|human)[.!?]*$/i;
const HELP =
  'I am the Genfeed agent. Tell me what to make, like a post, an image or a video, and I will ask before I publish anything. To reach a person, write to support@genfeed.ai.';

/**
 * A person talking to the Genfeed agent from a chat app. The turn runs like one
 * from the web app, under the account they linked; `BotChatDeliveryService`
 * brings its answer back to the chat.
 */
@Traced()
@Injectable()
export class BotChatService {
  private readonly context = { service: BotChatService.name };

  constructor(
    private readonly accountLinks: BotAccountLinksService,
    private readonly agentTurns: AgentTurnAcceptanceService,
    private readonly agent: AgentOrchestratorService,
    private readonly answers: BotChatAnswersService,
    private readonly buttons: BotChatButtonsService,
    private readonly threads: BotChatThreadsService,
    private readonly transports: BotChatTransportsService,
    private readonly cacheService: CacheService,
    private readonly logger: LoggerService,
  ) {}

  /**
   * Throws only when a new delivery of the same message can help: the message
   * id keeps it to one turn.
   */
  async handleMessage(message: BotChatMessage): Promise<void> {
    const transport = this.transports.get(message.platform);
    if (!transport) return;
    if (HELP_REQUEST.test(message.text.trim())) {
      await transport.sendText(message.remoteUserId, HELP);
      return;
    }

    const link = await this.accountLinks.resolve(
      message.platform,
      message.remoteUserId,
    );
    if (!link) {
      const { url } = await this.accountLinks.startFromChat(message);
      const response = buildBotConnectResponse(message.platform, url);
      await transport.sendText(message.remoteUserId, response.message, {
        link: response.link,
      });
      return;
    }
    if (!message.text) {
      await transport.sendText(message.remoteUserId, TEXT_ONLY);
      return;
    }

    const clientRequestId = buildBotChatRequestId(message, message.messageId);
    try {
      await this.continueConversation(link, message, clientRequestId);
    } catch (error: unknown) {
      const reason = readRefusalReason(error);
      if (!reason) throw error;
      this.logger.warn('A chat message to the agent was refused', {
        ...this.context,
        organizationId: link.organizationId,
        reason,
      });
      await transport.sendText(message.remoteUserId, reason);
      return;
    }
    await this.bestEffort(() =>
      transport.showTyping(message.remoteUserId, message.messageId),
    );
  }

  /** Never throws: a press that is delivered again would find its card gone. */
  async handlePress(press: BotChatPress): Promise<void> {
    const transport = this.transports.get(press.platform);
    if (!transport) return;
    try {
      await this.usePress(transport, press);
    } catch (error: unknown) {
      this.logger.error('A button press in a chat failed', {
        ...this.context,
        error,
        platform: press.platform,
      });
    }
  }

  private async usePress(
    transport: BotChatTransport,
    press: BotChatPress,
  ): Promise<void> {
    const target = this.buttons.read(press.data);
    const seen = target ? await this.buttons.peek(target.token) : null;
    const link = seen
      ? await this.accountLinks.resolve(press.platform, press.remoteUserId)
      : null;
    if (seen && !this.isOwnCard(seen, link)) {
      // The card and its buttons stay for the person they were sent to.
      await this.bestEffort(() =>
        transport.acknowledgePress(press, DEAD_BUTTON),
      );
      return;
    }
    const card = target && seen ? await this.buttons.take(target.token) : null;
    const action = target ? card?.actions[target.index] : undefined;
    if (!target || !card || !action) {
      await this.closeCard(transport, press, DEAD_BUTTON);
      return;
    }
    if (card.validUntil && !(new Date(card.validUntil) > new Date())) {
      await this.closeCard(transport, press, {
        isOnlyReply: false,
        text: 'This has expired.',
      });
      await transport.sendText(
        press.remoteUserId,
        'This has expired. Ask me again and I will prepare a new one.',
      );
      return;
    }

    try {
      await this.act(card, action, buildBotChatRequestId(press, target.token));
    } catch (error: unknown) {
      const reason = readRefusalReason(error);
      if (reason) {
        await this.closeCard(transport, press);
        await transport.sendText(press.remoteUserId, reason);
        return;
      }
      await this.buttons.restore(target.token, card);
      await this.bestEffort(() =>
        transport.acknowledgePress(press, PRESS_FAILED),
      );
      throw error;
    }
    await this.closeCard(transport, press, {
      isOnlyReply: false,
      text: action.label,
    });
    await this.bestEffort(() =>
      transport.showTyping(press.remoteUserId, press.pressId),
    );
  }

  /** The account may have been disconnected or linked anew since the send. */
  private isOwnCard(
    card: BotChatPendingCard,
    link: ResolvedBotAccountLink | null,
  ): boolean {
    return (
      link?.linkId === card.linkId &&
      link.organizationId === card.organizationId &&
      link.userId === card.userId
    );
  }

  private async act(
    card: BotChatPendingCard,
    action: BotChatCardAction,
    clientRequestId: string,
  ): Promise<void> {
    if (action.kind === 'ui_action') {
      await this.agent.handleThreadUiAction(
        {
          action: action.action,
          clientRequestId,
          expectedContextVersion: card.contextVersion,
          payload: action.payload,
          threadId: card.threadId,
        },
        this.contextOf(card),
      );
      return;
    }
    const content = await this.answers.answer(card, {
      answer: action.text,
      contextVersion: card.contextVersion,
      optionId: action.optionId,
      requestId: action.requestId,
      threadId: card.threadId,
    });
    await this.agentTurns.accept(
      {
        clientRequestId,
        content,
        expectedContextVersion: card.contextVersion,
        hostSupportsApproval: true,
        threadId: card.threadId,
      },
      this.contextOf(card),
    );
  }

  private async continueConversation(
    link: ResolvedBotAccountLink,
    message: BotChatMessage,
    clientRequestId: string,
  ): Promise<void> {
    const started = await this.threads.findStartedTurn(link, clientRequestId);
    if (started) {
      // The earlier delivery may have stopped before it kept its new thread.
      if (!link.threadId && started.threadId) {
        await this.accountLinks.setConversation(link, {
          threadId: started.threadId,
        });
      }
      return;
    }

    const thread = link.threadId
      ? await this.threads.find(link, link.threadId)
      : null;
    if (thread && link.threadId) {
      const { threadId } = link;
      const { contextVersion } = thread;
      // As in the web app, writing while the agent waits answers its question.
      const requestId = await this.answers.findOpenQuestion(link, threadId);
      const content = requestId
        ? await this.answers.answer(link, {
            answer: message.text,
            contextVersion,
            requestId,
            threadId,
          })
        : message.text;
      await this.agentTurns.accept(
        {
          clientRequestId,
          content,
          expectedContextVersion: contextVersion,
          hostSupportsApproval: true,
          threadId,
        },
        this.contextOf(link),
      );
      return;
    }
    await this.openConversation(link, message, clientRequestId);
  }

  /** Two quick first messages belong in one thread, so only one opens it. */
  private async openConversation(
    link: ResolvedBotAccountLink,
    message: BotChatMessage,
    clientRequestId: string,
  ): Promise<void> {
    const threadId = await this.cacheService.withLock(
      `bot-chat:open:${link.linkId}`,
      async () => {
        const current = await this.accountLinks.resolve(
          message.platform,
          message.remoteUserId,
        );
        if (current?.threadId !== link.threadId) return null;
        const turn = await this.agentTurns.accept(
          {
            brandId: link.brandId,
            clientRequestId,
            content: message.text,
            hostSupportsApproval: true,
          },
          this.contextOf(link),
        );
        await this.accountLinks.setConversation(link, {
          threadId: turn.threadId,
        });
        return turn.threadId;
      },
      OPENING_LOCK_SECONDS,
    );
    if (!threadId) {
      // The chat app delivers this message again, then into the new thread.
      throw new ServiceUnavailableException(
        'Another message is opening this conversation',
      );
    }
  }

  private contextOf(owner: BotAccountOwner): AgentChatContext {
    const { organizationId, userId } = owner;
    return {
      // A linked chat app is outside the Genfeed app: the turn keeps that.
      generationEntry: {
        attribution: GenerationEntryAttribution.SERVER_VERIFIED,
        channel: GenerationEntryChannel.CHAT_APP,
      },
      initiatingPrincipal: buildAgentInitiatingPrincipal({
        auth: { isApiKey: false, scopes: [] },
        organizationId,
        userId,
      }),
      organizationId,
      userId,
    };
  }

  private async closeCard(
    transport: BotChatTransport,
    press: BotChatPress,
    notice?: BotChatNotice,
  ): Promise<void> {
    await this.bestEffort(() => transport.acknowledgePress(press, notice));
    await this.bestEffort(() => transport.removeButtons(press));
  }

  private async bestEffort(step: () => Promise<void>): Promise<void> {
    try {
      await step();
    } catch (error: unknown) {
      this.logger.warn('A chat notice could not be sent', {
        ...this.context,
        error,
      });
    }
  }
}
