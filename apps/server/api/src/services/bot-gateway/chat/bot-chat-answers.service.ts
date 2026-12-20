import { AgentScopeContextService } from '@api/agent-context/agent-scope-context.service';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { AgentThreadEngineService } from '@api/services/agent-threading/services/agent-thread-engine.service';
import { resolveInputContinuationContent } from '@api/services/agent-threading/utils/agent-input-request-response.util';
import type { BotAccountOwner } from '@api/services/bot-account-links/interfaces/bot-account-link.interface';
import type { BotChatAnswer } from '@api/services/bot-gateway/chat/bot-chat.types';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

/**
 * Answers the question an agent thread waits on with what the person pressed
 * or wrote in the chat, under the same checks as an answer in the web app.
 */
@Traced()
@Injectable()
export class BotChatAnswersService {
  constructor(
    private readonly scopes: AgentScopeContextService,
    private readonly threadEngine: AgentThreadEngineService,
  ) {}

  /** The question the thread waits on now, as the web app picks it. */
  async findOpenQuestion(
    owner: BotAccountOwner,
    threadId: string,
  ): Promise<string | undefined> {
    const snapshot = await this.threadEngine.getSnapshot(
      threadId,
      owner.organizationId,
      owner.userId,
    );
    return snapshot.pendingInputRequests.at(-1)?.requestId;
  }

  /**
   * Records the answer and returns what the continuing turn is told. Answering
   * again with the same words is safe, so a repeated delivery can go on.
   */
  async answer(
    owner: BotAccountOwner,
    { answer, contextVersion, optionId, requestId, threadId }: BotChatAnswer,
  ): Promise<string> {
    const { organizationId, userId } = owner;
    const { existingScope: scope } = await this.scopes.prepareForTurn({
      expectedContextVersion: contextVersion,
      isApiKey: false,
      organizationId,
      scopes: [],
      threadId,
      userId,
    });
    if (!scope) throw new NotFoundException('Conversation');
    await this.scopes.assertConsequentialBoundary(scope, 'workflow');

    const optionIds = optionId === undefined ? undefined : [optionId];
    const question = await this.threadEngine.resolveInputRequest({
      answer,
      brandId: scope.brandId,
      contextVersion: scope.contextVersion,
      optionIds,
      organizationId,
      requestId,
      threadId,
      userId,
    });
    return resolveInputContinuationContent(question, { answer, optionIds });
  }
}
