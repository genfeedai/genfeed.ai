import type { CreateScheduledConversationDto } from '@api/collections/scheduled-conversations/dto/create-scheduled-conversation.dto';
import type { UpdateScheduledConversationDto } from '@api/collections/scheduled-conversations/dto/update-scheduled-conversation.dto';
import type {
  ScheduledConversationDocument,
  ScheduledConversationReadModel,
  ScheduledConversationRunStatus,
} from '@api/collections/scheduled-conversations/schemas/scheduled-conversation.schema';
import { WorkflowExecutionQueueService } from '@api/collections/workflows/services/workflow-execution-queue.service';
import {
  computeNextRunAtOrThrow,
  isSchedulableTimezone,
} from '@api/collections/workflows/utils/cron-schedule.util';
import {
  resolveScheduleInitiatingActor,
  toScheduleInitiatingActorWrite,
  type WorkflowSchedulePrincipal,
} from '@api/collections/workflows/utils/workflow-schedule-actor.util';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { scopedWhere } from '@api/tenancy/scoped-where';
import { AgentType } from '@genfeedai/contracts';
import { Prisma, WorkflowExecutionStatus } from '@genfeedai/prisma';
import { Traced } from '@libs/tracing/traced';
import { BadRequestException, Injectable } from '@nestjs/common';

/** A brand holds a handful of these; the list is bounded all the same. */
const LIST_LIMIT = 100;
const LAST_ERROR_MAX_LENGTH = 500;

export type ScheduledConversationScope = {
  brandId?: string;
  organizationId: string;
};

type SchedulerRow = Pick<
  ScheduledConversationDocument,
  'id' | 'isDeleted' | 'isEnabled' | 'organizationId' | 'schedule' | 'timezone'
>;

/**
 * Stores scheduled agent conversations and keeps one BullMQ job scheduler per
 * enabled row on the workflow-execution queue, registered on every save (the
 * scheduler lives in Redis, like every workflow cron). Each fire is handled by
 * `ScheduledConversationRunnerService`, which sends the stored prompt into the
 * schedule's thread. The cron and timezone are validated with the same rules
 * and messages as workflow schedules.
 */
@Traced()
@Injectable()
export class ScheduledConversationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly queueService: WorkflowExecutionQueueService,
  ) {}

  async list(
    scope: ScheduledConversationScope,
  ): Promise<ScheduledConversationReadModel[]> {
    const rows = await this.prisma.scheduledConversation.findMany({
      orderBy: { createdAt: 'desc' },
      take: LIST_LIMIT,
      where: scopedWhere(scope.organizationId, {
        ...(scope.brandId ? { brandId: scope.brandId } : {}),
      }),
    });
    return this.toReadModels(scope.organizationId, rows);
  }

  async findOne(
    id: string,
    scope: ScheduledConversationScope,
  ): Promise<ScheduledConversationReadModel | null> {
    const row = await this.findRow(id, scope);
    if (!row) {
      return null;
    }
    const [model] = await this.toReadModels(scope.organizationId, [row]);
    return model ?? null;
  }

  findRow(
    id: string,
    scope: ScheduledConversationScope,
  ): Promise<ScheduledConversationDocument | null> {
    return this.prisma.scheduledConversation.findFirst({
      where: scopedWhere(scope.organizationId, {
        id,
        ...(scope.brandId ? { brandId: scope.brandId } : {}),
      }),
    });
  }

  async create(input: {
    brandId: string;
    dto: CreateScheduledConversationDto;
    organizationId: string;
    principal: WorkflowSchedulePrincipal;
    userId: string;
  }): Promise<ScheduledConversationReadModel> {
    const { brandId, dto, organizationId, principal, userId } = input;
    this.assertSchedulable(dto.schedule, dto.timezone);
    const isEnabled = dto.isEnabled ?? true;

    const row = await this.prisma.scheduledConversation.create({
      data: {
        agentType: dto.agentType ?? AgentType.GENERAL,
        brandId,
        isEnabled,
        label: dto.label,
        organizationId,
        prompt: dto.prompt,
        schedule: dto.schedule,
        scheduleInitiatingActor: toScheduleInitiatingActorWrite(
          resolveScheduleInitiatingActor({
            isEnabled,
            organizationId,
            principal,
            schedule: dto.schedule,
          }),
        ),
        timezone: dto.timezone,
        userId,
      },
    });
    // A failed registration must reach the caller rather than leave a saved
    // schedule that never fires.
    await this.syncScheduler(row);
    const [model] = await this.toReadModels(organizationId, [row]);
    return model;
  }

  /**
   * Saves the fields given. Every save that leaves the schedule enabled binds
   * the saver as the actor its runs act as; a paused schedule holds no actor.
   */
  async update(
    id: string,
    scope: ScheduledConversationScope,
    dto: UpdateScheduledConversationDto,
    principal: WorkflowSchedulePrincipal,
  ): Promise<ScheduledConversationReadModel | null> {
    const existing = await this.findRow(id, scope);
    if (!existing) {
      return null;
    }

    const schedule = dto.schedule ?? existing.schedule;
    const timezone = dto.timezone ?? existing.timezone;
    const isEnabled = dto.isEnabled ?? existing.isEnabled;
    this.assertSchedulable(schedule, timezone);

    const row = await this.prisma.scheduledConversation.update({
      data: {
        ...(dto.agentType !== undefined ? { agentType: dto.agentType } : {}),
        ...(dto.label !== undefined ? { label: dto.label } : {}),
        ...(dto.prompt !== undefined ? { prompt: dto.prompt } : {}),
        isEnabled,
        schedule,
        scheduleInitiatingActor: toScheduleInitiatingActorWrite(
          resolveScheduleInitiatingActor({
            isEnabled,
            organizationId: scope.organizationId,
            principal,
            schedule,
          }),
        ),
        timezone,
        // Resuming clears the note left by a hold.
        ...(isEnabled && !existing.isEnabled ? { lastError: null } : {}),
      },
      where: scopedWhere(scope.organizationId, { id: existing.id }),
    });
    await this.syncScheduler(row);
    const [model] = await this.toReadModels(scope.organizationId, [row]);
    return model;
  }

  async remove(
    id: string,
    scope: ScheduledConversationScope,
  ): Promise<ScheduledConversationReadModel | null> {
    const existing = await this.findRow(id, scope);
    if (!existing) {
      return null;
    }
    const row = await this.prisma.scheduledConversation.update({
      data: {
        isDeleted: true,
        isEnabled: false,
        scheduleInitiatingActor: Prisma.DbNull,
      },
      where: scopedWhere(scope.organizationId, { id: existing.id }),
    });
    await this.queueService.removeScheduledConversationScheduler(row.id);
    const [model] = await this.toReadModels(scope.organizationId, [row]);
    return model;
  }

  /** A run was accepted: remember its execution and the thread it posted in. */
  async recordRunStarted(
    id: string,
    organizationId: string,
    run: { executionId: string; threadId: string },
  ): Promise<void> {
    await this.prisma.scheduledConversation.update({
      data: {
        lastError: null,
        lastExecutionId: run.executionId,
        lastRunAt: new Date(),
        threadId: run.threadId,
      },
      where: scopedWhere(organizationId, { id }),
    });
  }

  /** A run could not be started; the reason is shown on the Scheduled page. */
  async recordRunFailed(
    id: string,
    organizationId: string,
    reason: string,
  ): Promise<void> {
    await this.prisma.scheduledConversation.update({
      data: {
        lastError: reason.slice(0, LAST_ERROR_MAX_LENGTH),
        lastExecutionId: null,
        lastRunAt: new Date(),
      },
      where: scopedWhere(organizationId, { id }),
    });
  }

  /**
   * Pauses a schedule whose actor is missing or lost access. The cron and
   * prompt stay, so a person can resume it, which binds them as the actor.
   */
  async hold(id: string, organizationId: string, reason: string) {
    await this.prisma.scheduledConversation.update({
      data: {
        isEnabled: false,
        lastError: reason.slice(0, LAST_ERROR_MAX_LENGTH),
        scheduleInitiatingActor: Prisma.DbNull,
      },
      where: scopedWhere(organizationId, { id }),
    });
    await this.queueService.removeScheduledConversationScheduler(id);
  }

  async unschedule(id: string): Promise<void> {
    await this.queueService.removeScheduledConversationScheduler(id);
  }

  private async syncScheduler(row: SchedulerRow): Promise<void> {
    if (row.isDeleted || !row.isEnabled) {
      await this.queueService.removeScheduledConversationScheduler(row.id);
      return;
    }
    await this.queueService.upsertScheduledConversationScheduler({
      cronExpression: row.schedule,
      organizationId: row.organizationId,
      scheduledConversationId: row.id,
      timezone: row.timezone || 'UTC',
    });
  }

  private assertSchedulable(schedule: string, timezone: string): void {
    if (!isSchedulableTimezone(timezone)) {
      throw new BadRequestException(
        `Invalid timezone "${timezone}". Use an IANA timezone name, for example "Europe/Berlin".`,
      );
    }
    try {
      computeNextRunAtOrThrow(schedule, timezone);
    } catch {
      throw new BadRequestException(
        `Invalid cron expression "${schedule}". Use a valid cron schedule, for example "0 9 * * 1-5" for weekdays at 9:00 AM.`,
      );
    }
  }

  /**
   * The last run's status is its agent-turn execution's status, read in one
   * query for the whole page; a run that could not start is `failed`.
   */
  private async toReadModels(
    organizationId: string,
    rows: ScheduledConversationDocument[],
  ): Promise<ScheduledConversationReadModel[]> {
    const executionIds = rows
      .map((row) => row.lastExecutionId)
      .filter((value): value is string => Boolean(value));
    const executions = executionIds.length
      ? await this.prisma.workflowExecution.findMany({
          select: { id: true, status: true },
          where: scopedWhere(organizationId, { id: { in: executionIds } }),
        })
      : [];
    const statusById = new Map(
      executions.map((execution) => [execution.id, execution.status]),
    );

    return rows.map(({ scheduleInitiatingActor: _actor, ...row }) => ({
      ...row,
      lastStatus: row.lastError
        ? 'failed'
        : toRunStatus(
            row.lastExecutionId
              ? statusById.get(row.lastExecutionId)
              : undefined,
          ),
      nextRunAt: computeNextRunAt(row),
    }));
  }
}

function toRunStatus(
  status: WorkflowExecutionStatus | undefined,
): ScheduledConversationRunStatus | null {
  switch (status) {
    case WorkflowExecutionStatus.COMPLETED:
      return 'completed';
    case WorkflowExecutionStatus.FAILED:
    case WorkflowExecutionStatus.CANCELLED:
      return 'failed';
    case WorkflowExecutionStatus.PENDING:
    case WorkflowExecutionStatus.RUNNING:
      return 'running';
    default:
      return null;
  }
}

/** Derived at read time, like a workflow's, so it never drifts from the cron. */
function computeNextRunAt(
  row: Pick<
    ScheduledConversationDocument,
    'isEnabled' | 'isDeleted' | 'schedule' | 'timezone'
  >,
): string | null {
  if (!row.isEnabled || row.isDeleted) {
    return null;
  }
  try {
    return computeNextRunAtOrThrow(
      row.schedule,
      row.timezone || 'UTC',
    ).toISOString();
  } catch {
    return null;
  }
}
