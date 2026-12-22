import { randomUUID } from 'node:crypto';
import { BrandAccessService } from '@api/authorization/brand-access/brand-access.service';
import { refreshWorkflowActor } from '@api/authorization/brand-access/workflow-actor.util';
import type { ScheduledConversationDocument } from '@api/collections/scheduled-conversations/schemas/scheduled-conversation.schema';
import {
  type ScheduledConversationScope,
  ScheduledConversationsService,
} from '@api/collections/scheduled-conversations/services/scheduled-conversations.service';
import {
  toRunNowRequestId,
  toScheduledFireRequestId,
} from '@api/collections/scheduled-conversations/utils/scheduled-turn-request-id.util';
import type { WorkflowSchedulePrincipal } from '@api/collections/workflows/utils/workflow-schedule-actor.util';
import { OrganizationModuleAccessService } from '@api/common/organization-modules/organization-module-access.service';
import { assertScheduledAutomationAccess } from '@api/common/organization-modules/scheduled-module-access.util';
import { AgentTurnAcceptanceService } from '@api/services/agent-orchestrator/agent-turn-acceptance.service';
import type { AgentTurnAcknowledgement } from '@api/services/agent-orchestrator/interfaces/agent-chat.interface';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { scopedWhere } from '@api/tenancy/scoped-where';
import { isCloudDeployment } from '@genfeedai/config';
import { AgentType } from '@genfeedai/contracts';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { ForbiddenException, HttpException, Injectable } from '@nestjs/common';

const LOG_CONTEXT = 'ScheduledConversationRunnerService';
const ARCHIVED_THREAD_STATUS = 'archived';
const UNAVAILABLE_RUN_REASON = 'The conversation could not be started.';
const HELD_ACTOR_MISSING_REASON =
  'Paused: nobody is bound to run this schedule. Resume it to run it as you.';
const HELD_ACTOR_DENIED_REASON =
  'Paused: the person who scheduled this no longer has access to the brand. Resume it to run it as you.';

type RunAuthority =
  | { isHeld: false; principal?: WorkflowSchedulePrincipal; userId: string }
  | { isHeld: true; reason: string };

const AGENT_TYPES = new Set<string>(Object.values(AgentType));

/**
 * Runs a scheduled conversation: sends its stored prompt as a new turn into
 * the schedule's one thread, through the same acceptance path as a message a
 * person types. A scheduled fire acts as the actor bound when the schedule was
 * saved, re-read live (Cloud holds the schedule when there is none or it lost
 * access); Run now acts as the person who clicked it.
 */
@Traced()
@Injectable()
export class ScheduledConversationRunnerService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly logger: LoggerService,
    private readonly scheduledConversations: ScheduledConversationsService,
    private readonly turnAcceptance: AgentTurnAcceptanceService,
    private readonly brandAccess: BrandAccessService,
    private readonly moduleAccess: OrganizationModuleAccessService,
  ) {}

  /**
   * Called by the workers' `scheduled-conversation-fire` handler. BullMQ fires
   * once per tick, and the tick's job id keys the turn, so a redelivered job
   * resolves to the same turn instead of a second one.
   */
  async executeScheduledFire(
    scheduledConversationId: string,
    organizationId: string,
    fireJobId: string | undefined,
  ): Promise<void> {
    const due = await this.loadDueRow(scheduledConversationId, organizationId);
    if (!due) {
      return;
    }

    try {
      await assertScheduledAutomationAccess(
        this.moduleAccess,
        due.organizationId,
      );
    } catch (error: unknown) {
      if (error instanceof HttpException && error.getStatus() === 403) {
        this.logger.debug(
          `Skipped scheduled conversation ${due.id}: Automation is disabled or needs a subscription`,
          LOG_CONTEXT,
        );
        return;
      }
      throw error;
    }

    // The access check can wait for seconds, so act on the schedule as it is now:
    // it may have been paused, edited or bound to another actor meanwhile.
    const row = await this.loadDueRow(scheduledConversationId, organizationId);
    if (!row) {
      return;
    }

    const authority = await this.resolveScheduledAuthority(row);
    if (authority.isHeld) {
      await this.scheduledConversations.hold(
        row.id,
        row.organizationId,
        authority.reason,
      );
      this.logger.warn(
        `Scheduled conversation ${row.id} held: ${authority.reason}`,
        LOG_CONTEXT,
      );
      return;
    }

    try {
      await this.dispatch(row, {
        clientRequestId: toScheduledFireRequestId(
          row.id,
          fireJobId ?? randomUUID(),
        ),
        principal: authority.principal,
        userId: authority.userId,
      });
    } catch (error: unknown) {
      // Recorded on the row for the Scheduled page; the next tick tries again.
      this.logger.error(
        `Scheduled conversation ${row.id} could not start its run`,
        error,
        LOG_CONTEXT,
      );
    }
  }

  /** The schedule if it is still enabled; otherwise its cron is dropped. */
  private async loadDueRow(
    scheduledConversationId: string,
    organizationId: string,
  ): Promise<ScheduledConversationDocument | null> {
    const row = await this.prisma.scheduledConversation.findFirst({
      where: scopedWhere(organizationId, {
        id: scheduledConversationId,
        isEnabled: true,
      }),
    });
    if (!row) {
      this.logger.warn(
        `Scheduled conversation ${scheduledConversationId} not found or paused`,
        LOG_CONTEXT,
      );
      await this.scheduledConversations.unschedule(scheduledConversationId);
      return null;
    }
    return row;
  }

  /** Run now: one turn as the person who asked, whatever the schedule's state. */
  async runNow(
    id: string,
    scope: ScheduledConversationScope,
    principal: WorkflowSchedulePrincipal,
  ): Promise<AgentTurnAcknowledgement | null> {
    const row = await this.scheduledConversations.findRow(id, scope);
    if (!row) {
      return null;
    }
    await this.brandAccess.assert(principal, row.brandId);
    return this.dispatch(row, {
      clientRequestId: toRunNowRequestId(row.id, randomUUID()),
      principal,
      userId: principal.userId,
    });
  }

  private async dispatch(
    row: ScheduledConversationDocument,
    run: {
      clientRequestId: string;
      principal?: WorkflowSchedulePrincipal;
      userId: string;
    },
  ): Promise<AgentTurnAcknowledgement> {
    const threadId = await this.reusableThreadId(row, run.userId);
    let acknowledgement: AgentTurnAcknowledgement;
    try {
      acknowledgement = await this.turnAcceptance.accept(
        {
          ...(AGENT_TYPES.has(row.agentType)
            ? { agentType: row.agentType as AgentType }
            : {}),
          brandId: row.brandId,
          clientRequestId: run.clientRequestId,
          content: row.prompt,
          ...(threadId ? { threadId } : {}),
        },
        {
          ...(run.principal
            ? {
                apiKeyContext: {
                  apiKeyId: run.principal.apiKeyId,
                  isApiKey: run.principal.isApiKey,
                  scopes: run.principal.scopes,
                },
                initiatingPrincipal: run.principal,
              }
            : {}),
          organizationId: row.organizationId,
          userId: run.userId,
        },
      );
    } catch (error: unknown) {
      await this.scheduledConversations.recordRunFailed(
        row.id,
        row.organizationId,
        describeRunFailure(error),
      );
      throw error;
    }

    if (!threadId) {
      // A new thread is titled from the prompt; the schedule's name reads better.
      await this.prisma.agentThread.updateMany({
        data: { title: row.label },
        where: scopedWhere(row.organizationId, {
          id: acknowledgement.threadId,
        }),
      });
    }
    await this.scheduledConversations.recordRunStarted(
      row.id,
      row.organizationId,
      {
        executionId: acknowledgement.executionId,
        threadId: acknowledgement.threadId,
      },
    );
    return acknowledgement;
  }

  /**
   * Every run posts into the schedule's thread while it is live and belongs to
   * the person the run acts as. Otherwise (deleted, archived, or another
   * person's) the run starts a new thread, which becomes the schedule's thread.
   */
  private async reusableThreadId(
    row: ScheduledConversationDocument,
    userId: string,
  ): Promise<string | undefined> {
    if (!row.threadId) {
      return undefined;
    }
    const thread = await this.prisma.agentThread.findFirst({
      select: { status: true },
      where: scopedWhere(row.organizationId, { id: row.threadId, userId }),
    });
    if (
      !thread ||
      String(thread.status).toLowerCase() === ARCHIVED_THREAD_STATUS
    ) {
      return undefined;
    }
    return row.threadId;
  }

  /**
   * Cloud runs a fire only as the actor bound when the schedule was saved,
   * after re-reading its live authority (membership, API key, brand access).
   * Self-hosted runs as that actor when there is one, else as the creator.
   */
  private async resolveScheduledAuthority(
    row: ScheduledConversationDocument,
  ): Promise<RunAuthority> {
    const persisted = row.scheduleInitiatingActor ?? undefined;
    if (persisted === undefined) {
      return isCloudDeployment()
        ? { isHeld: true, reason: HELD_ACTOR_MISSING_REASON }
        : { isHeld: false, userId: row.userId };
    }
    try {
      const actor = await refreshWorkflowActor(
        this.prisma,
        this.brandAccess,
        persisted,
        row.organizationId,
      );
      if (!actor) {
        return { isHeld: true, reason: HELD_ACTOR_MISSING_REASON };
      }
      await this.brandAccess.assert(actor, row.brandId);
      return { isHeld: false, principal: actor, userId: actor.userId };
    } catch (error: unknown) {
      if (error instanceof ForbiddenException) {
        return { isHeld: true, reason: HELD_ACTOR_DENIED_REASON };
      }
      throw error;
    }
  }
}

/** Only an HTTP refusal carries a message meant for people; nothing else leaks. */
function describeRunFailure(error: unknown): string {
  if (error instanceof HttpException && error.getStatus() < 500) {
    return error.message;
  }
  return UNAVAILABLE_RUN_REASON;
}
