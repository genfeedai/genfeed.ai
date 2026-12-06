import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { AgentLocalTurnCardsService } from '@api/collections/agent-threads/services/agent-local-turn-cards.service';
import { AgentThreadAccessService } from '@api/collections/agent-threads/services/agent-thread-access.service';
import { buildAgentThreadActor } from '@api/collections/agent-threads/utils/agent-thread-actor.util';
import { AgentStreamPublisherService } from '@api/services/agent-orchestrator/agent-stream-publisher.service';
import { AgentThreadAccessLevel } from '@genfeedai/contracts';
import type { AgentUiAction } from '@genfeedai/contracts/interfaces';
import { Traced } from '@libs/tracing/traced';
import { ForbiddenException, Injectable } from '@nestjs/common';

export interface AgentLocalTurnRef {
  organizationId: string;
  threadId: string;
  turnId: string;
  userId: string;
}

/**
 * Cards of a turn that runs on the member's own CLI. The tool call reaches the
 * shared executor over MCP with the thread and turn ids; the server proves the
 * member owns that thread before it runs anything, then keeps the cards the
 * executor returned so Desktop can show them and the saved turn can carry them.
 */
@Traced()
@Injectable()
export class AgentLocalTurnService {
  constructor(
    private readonly threadAccess: AgentThreadAccessService,
    private readonly cards: AgentLocalTurnCardsService,
    private readonly publisher: AgentStreamPublisherService,
  ) {}

  /**
   * Only the thread's owner saves a local turn, so only the owner may add to
   * it. Answers with the brands the caller may read, `undefined` for every
   * brand, the same reach the thread's own messages are read with.
   */
  async assertOwner(
    user: User,
    ref: AgentLocalTurnRef,
  ): Promise<string[] | undefined> {
    const access = await this.threadAccess.assertAccess(
      buildAgentThreadActor(user, ref.organizationId, ref.userId),
      ref.threadId,
      'collaborate',
    );
    if (access.accessLevel !== AgentThreadAccessLevel.OWNER) {
      throw new ForbiddenException(
        'Only the owner of a thread can run a local turn in it.',
      );
    }
    return access.historyBrandIds;
  }

  /** Keeps the cards with the brand the tool ran under, when it named one. */
  keep(
    ref: AgentLocalTurnRef,
    uiActions: readonly AgentUiAction[],
    brandId?: string,
  ) {
    return this.cards.append(ref.threadId, ref.turnId, uiActions, brandId);
  }

  /**
   * The kept cards the caller's brand reach allows, with their media
   * authorized for the member. Owner checked by the caller.
   */
  async read(
    ref: AgentLocalTurnRef,
    brandIds?: readonly string[],
  ): Promise<AgentUiAction[]> {
    const uiActions = await this.cards.list(ref.threadId, ref.turnId, brandIds);
    if (uiActions.length === 0) {
      return uiActions;
    }
    const projected = await this.publisher.projectMediaPayload({
      threadId: ref.threadId,
      uiActions,
      userId: ref.userId,
    });
    return projected.uiActions;
  }
}
