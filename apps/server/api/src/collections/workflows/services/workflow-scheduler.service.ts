import { BrandAccessService } from '@api/authorization/brand-access/brand-access.service';
import { refreshWorkflowActor } from '@api/authorization/brand-access/workflow-actor.util';
import { readStoredBrandLimit } from '@api/collections/workflow-executions/services/run-brand-limit.util';
import { WorkflowExecutionsService } from '@api/collections/workflow-executions/services/workflow-executions.service';
import type { WorkflowDocument } from '@api/collections/workflows/schemas/workflow.schema';
import { WorkflowExecutionQueueService } from '@api/collections/workflows/services/workflow-execution-queue.service';
import {
  EXECUTABLE_WORKFLOW_SELECT,
  WorkflowExecutorService,
} from '@api/collections/workflows/services/workflow-executor.service';
import { reconcileSeededWorkflowBeforeScheduledRun } from '@api/collections/workflows/services/workflow-platform-seed-reconcile.util';
import { retryConnectionAcquisition } from '@api/collections/workflows/utils/connection-acquisition-retry.util';
import {
  computeNextRunAtOrThrow,
  isSchedulableTimezone,
} from '@api/collections/workflows/utils/cron-schedule.util';
import { retryAbortedTransaction } from '@api/collections/workflows/utils/serializable-retry.util';
import { hasStoredWorkflowGenerationBrandSource } from '@api/collections/workflows/utils/workflow-generation-actor-admission.util';
import {
  isCanonicalPlatformSeed,
  isPlatformRunCopy,
} from '@api/collections/workflows/utils/workflow-platform-seed.util';
import {
  resolveScheduleInitiatingActor,
  toScheduleInitiatingActorWrite,
  type WorkflowSchedulePrincipal,
} from '@api/collections/workflows/utils/workflow-schedule-actor.util';
import { hydrateWorkflowDefinition } from '@api/collections/workflows/workflow-version-definition';
import { readModuleAccessDenial } from '@api/common/organization-modules/module-access-denial.util';
import { OrganizationModuleAccessService } from '@api/common/organization-modules/organization-module-access.service';
import { runWithOrganizationModule } from '@api/common/organization-modules/organization-module-execution.context';
import { assertScheduledAutomationAccess } from '@api/common/organization-modules/scheduled-module-access.util';
import { scopedWhere } from '@api/index';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { isCloudDeployment } from '@genfeedai/config';
import { WorkflowExecutionTrigger, WorkflowStatus } from '@genfeedai/contracts';
import { Prisma } from '@genfeedai/prisma';
import { ConfigService } from '@libs/config/config.service';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  type OnModuleInit,
} from '@nestjs/common';

function toWorkflowDocument(workflow: unknown): WorkflowDocument {
  return hydrateWorkflowDefinition(workflow as Record<string, unknown>);
}

type SchedulableWorkflow = Pick<
  WorkflowDocument,
  'id' | 'isScheduleEnabled' | 'schedule' | 'timezone'
>;

/**
 * Who a scheduled fire runs as. In Cloud it is the actor bound when the schedule was
 * saved, re-checked live; a schedule without one, or whose actor lost authority, is held.
 * A seeded platform workflow that still matches its canonical template runs as the seeding
 * user under platform authority and never carries an actor.
 */
type ScheduledRunAuthority =
  | { isHeld: false; userId: string }
  | { isHeld: true; reason: HoldReason; userId: string };

/** Why a schedule was paused and what to do, after the workflow's name. */
const PAUSED_SCHEDULE_REASONS = {
  'actor-denied':
    'the person or API key it runs for no longer has access to the workspace. Turn the schedule back on to run it as you: it stays off until you do.',
  'actor-missing':
    'it does not say who it runs for. Turn the schedule back on to run it as you: it stays off until you do.',
  'brand-lost':
    'the person it runs for lost access to a brand it uses. Get the brand back from an owner or admin, or save the workflow with your own brands. Then turn the schedule back on: it stays off until you do.',
  'platform-seed-invalid':
    'the workflow is no longer the one Genfeed set up. Turn the schedule back on to run it as you: it stays off until you do.',
} as const;

type HoldReason = keyof typeof PAUSED_SCHEDULE_REASONS;

type PreparedScheduledRun = {
  defaultInputValues: Record<string, unknown>;
  organizationId: string;
  userId: string;
  workflowDocument: WorkflowDocument;
};

/** A fire that paused its schedule instead of running. */
type HeldScheduledRun = {
  heldBecause: HoldReason;
  organizationId: string;
  userId: string;
  workflowId: string;
  workflowLabel: string;
  workflowVersionId: string | undefined;
};

type ScheduledRunWorkflow = {
  brandId: string | null;
  currentVersion?: { contentHash?: string | null; graph?: unknown } | null;
  organizationId: string;
  platformSeedKey: string | null;
  scheduleInitiatingActor: Prisma.JsonValue | null;
  userId: string;
};

/** The scheduler needs the stored version hash to prove a platform-marked row is canonical. */
const SCHEDULED_WORKFLOW_SELECT = {
  ...EXECUTABLE_WORKFLOW_SELECT,
  currentVersion: {
    select: {
      ...EXECUTABLE_WORKFLOW_SELECT.currentVersion.select,
      contentHash: true,
    },
  },
  platformSeedKey: true,
  scheduleInitiatingActor: true,
  templateInstantiationKey: true,
} as const;

/**
 * Owns the producer side of workflow cron scheduling.
 *
 * Schedules live as BullMQ Job Schedulers on the `workflow-execution` queue
 * (one scheduler per workflow, keyed on the workflow id). Upserts are
 * idempotent across API replicas, so exactly one delayed fire exists per tick
 * regardless of replica count — no in-process CronJobs, no fire-window locks.
 *
 * Workers consume the resulting `scheduled-fire` jobs and call back into
 * `executeScheduledWorkflow` to run the workflow.
 */
@Traced()
@Injectable()
export class WorkflowSchedulerService implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(LoggerService)
    private readonly logger: LoggerService,
    private readonly configService: ConfigService,
    private readonly workflowExecutorService: WorkflowExecutorService,
    private readonly workflowExecutionQueueService: WorkflowExecutionQueueService,
    private readonly moduleAccess: OrganizationModuleAccessService,
    private readonly brandAccess: BrandAccessService,
    private readonly workflowExecutionsService: WorkflowExecutionsService,
  ) {}

  async onModuleInit() {
    if (!this.configService.isDevSchedulersEnabled) {
      this.logger.log(
        'Workflow schedulers disabled for local development',
        'WorkflowSchedulerService',
      );

      return;
    }

    // One-time boot sync: upsert a job scheduler for every enabled scheduled
    // workflow. Idempotent per scheduler id, so any number of replicas booting
    // concurrently converge on one scheduler per workflow. This seeds rows
    // created before the BullMQ migration and heals drift after restarts.
    await this.syncAllWorkflowSchedulers();
  }

  /**
   * Upsert job schedulers for all enabled scheduled workflows.
   */
  async syncAllWorkflowSchedulers(): Promise<void> {
    try {
      const workflows = await this.prisma.workflow.findMany({
        select: {
          id: true,
          isScheduleEnabled: true,
          schedule: true,
          timezone: true,
        },
        where: {
          isDeleted: false,
          isScheduleEnabled: true,
          schedule: { not: null },
          // Canonical workflow status is the lowercase enum value ('active');
          // the column is a drifted String (see schema). Must match what
          // createWorkflow / the executor persist, or scheduled rows never load.
          status: WorkflowStatus.ACTIVE,
        },
      });

      this.logger.log(
        `Syncing ${workflows.length} workflow job schedulers`,
        'WorkflowSchedulerService',
      );

      for (const workflow of workflows) {
        await this.scheduleWorkflow(workflow as SchedulableWorkflow);
      }
    } catch (error) {
      this.logger.error(
        'Failed to sync workflow job schedulers',
        error,
        'WorkflowSchedulerService',
      );
    }
  }

  /**
   * Upsert the BullMQ job scheduler for a workflow's cron schedule.
   */
  async scheduleWorkflow(workflow: SchedulableWorkflow): Promise<void> {
    const workflowId = String(
      (workflow as unknown as Record<string, unknown>).id ??
        (workflow as unknown as { id: string }).id,
    );

    if (!workflow.schedule || !workflow.isScheduleEnabled) {
      await this.unscheduleWorkflow(workflowId);
      return;
    }

    try {
      await this.workflowExecutionQueueService.upsertWorkflowScheduler({
        cronExpression: workflow.schedule,
        timezone: workflow.timezone || 'UTC',
        workflowId,
      });

      this.logger.log(
        `Scheduled workflow ${workflowId} with cron: ${workflow.schedule}`,
        'WorkflowSchedulerService',
      );
    } catch (error) {
      this.logger.error(
        `Failed to schedule workflow ${workflowId}`,
        error,
        'WorkflowSchedulerService',
      );
    }
  }

  /**
   * Remove the BullMQ job scheduler for a workflow. Idempotent.
   */
  async unscheduleWorkflow(workflowId: string): Promise<void> {
    try {
      await this.workflowExecutionQueueService.removeWorkflowScheduler(
        workflowId,
      );

      this.logger.log(
        `Unscheduled workflow ${workflowId}`,
        'WorkflowSchedulerService',
      );
    } catch (error) {
      this.logger.error(
        `Failed to unschedule workflow ${workflowId}`,
        error,
        'WorkflowSchedulerService',
      );
    }
  }

  /**
   * Execute a scheduled workflow. Called by the workers' `scheduled-fire`
   * processor — BullMQ already guarantees a single fire per tick, so no
   * cross-replica locking is needed here. The fire job has one attempt, so an
   * error before dispatch is thrown and marks that job failed; swallowing it
   * would report a run that never started as processed.
   */
  async executeScheduledWorkflow(
    workflowId: string,
    scheduledFireJobId?: string,
  ): Promise<void> {
    const run = await retryConnectionAcquisition(() =>
      this.prepareScheduledRun(workflowId),
    );
    if (!run) {
      return;
    }
    if ('heldBecause' in run) {
      await this.recordPausedSchedule(run, scheduledFireJobId);
      return;
    }
    const { defaultInputValues, organizationId, userId, workflowDocument } =
      run;

    const executePromise = runWithOrganizationModule(
      { organizationId, moduleId: 'automation' },
      () =>
        this.workflowExecutorService.executeManualWorkflowDocument(
          workflowDocument,
          userId,
          organizationId,
          defaultInputValues,
          {
            scheduledFireJobId,
            triggeredBy: 'schedule',
          },
          WorkflowExecutionTrigger.SCHEDULED,
        ),
    );

    executePromise.catch((error) => {
      this.logger.error(
        `Scheduled execution failed for workflow ${workflowId}`,
        error,
        'WorkflowSchedulerService',
      );
    });

    this.logger.log(
      `Started scheduled execution for workflow ${workflowId}`,
      'WorkflowSchedulerService',
    );
  }

  /**
   * Everything a fire does before dispatch. Null when it must not run. The
   * execution count is the last write, so repeating this after a statement that
   * never got a connection cannot count or start the fire twice.
   */
  private async prepareScheduledRun(
    workflowId: string,
  ): Promise<PreparedScheduledRun | HeldScheduledRun | null> {
    const due = await this.loadDueWorkflow(workflowId);
    if (!due) {
      return null;
    }

    const wUserId = due.userId;
    const wOrgId = due.organizationId;

    // Skip execution for systemic workflows (templates without user/org)
    if (!wUserId || !wOrgId) {
      this.logger.warn(
        `Scheduled workflow ${workflowId} is a systemic template and cannot be executed directly`,
        'WorkflowSchedulerService',
      );
      await this.unscheduleWorkflow(workflowId);
      return null;
    }

    try {
      await assertScheduledAutomationAccess(this.moduleAccess, wOrgId);
    } catch (error: unknown) {
      if (readModuleAccessDenial(error)) {
        this.logger.debug(
          `Skipped scheduled workflow ${workflowId}: Automation is switched off or needs a subscription`,
          'WorkflowSchedulerService',
        );
        return null;
      }
      throw error;
    }

    // The access check can wait for seconds, so act on the schedule as it is now:
    // it may have been paused, edited or bound to another actor meanwhile.
    const workflow = await this.loadDueWorkflow(workflowId);
    if (!workflow) {
      return null;
    }

    await this.markCanonicalSeedBeforeRun(workflow);
    if (isPlatformRunCopy(workflow)) {
      await this.unscheduleWorkflow(workflowId);
      return null;
    }
    const authority = await this.resolveScheduledRunAuthority(workflow);
    if (authority.isHeld) {
      await this.holdScheduledWorkflow(
        workflowId,
        wOrgId,
        authority.reason,
        workflow.platformSeedKey,
      );
      return {
        heldBecause: authority.reason,
        organizationId: wOrgId,
        userId: authority.userId,
        workflowId,
        workflowLabel: workflow.label ?? 'Untitled workflow',
        workflowVersionId: workflow.currentVersion?.id,
      };
    }

    const workflowDocument = toWorkflowDocument(workflow);
    const defaultInputValues = this.getDefaultInputValues(workflowDocument);
    const missingRequiredInputs = this.getMissingRequiredInputKeys(
      workflowDocument,
      defaultInputValues,
    );

    if (missingRequiredInputs.length > 0) {
      await this.prisma.workflow.update({
        data: {
          isScheduleEnabled: false,
          scheduleInitiatingActor: Prisma.DbNull,
        },
        where: scopedWhere(wOrgId, { id: workflowId }),
      });
      await this.unscheduleWorkflow(workflowId);

      this.logger.warn(
        `Scheduled workflow ${workflowId} disabled because required input defaults are missing: ${missingRequiredInputs.join(', ')}`,
        'WorkflowSchedulerService',
      );
      return null;
    }

    // An aborted write rolled back, so repeating it cannot count the fire twice,
    // and nothing has been dispatched yet.
    await retryAbortedTransaction(() =>
      this.prisma.workflow.update({
        data: {
          executionCount: { increment: 1 },
          lastExecutedAt: new Date(),
        },
        where: scopedWhere(wOrgId, { id: workflowId }),
      }),
    );

    return {
      defaultInputValues,
      organizationId: wOrgId,
      userId: authority.userId,
      workflowDocument,
    };
  }

  /** The workflow if its schedule is still live; otherwise its cron is dropped. */
  private async loadDueWorkflow(workflowId: string) {
    const workflow = await this.prisma.workflow.findFirst({
      select: SCHEDULED_WORKFLOW_SELECT,
      where: {
        id: workflowId,
        isDeleted: false,
        isScheduleEnabled: true,
        // Canonical workflow status is the lowercase enum value ('active');
        // the column is a drifted String (see schema). Must match what
        // createWorkflow / the executor persist, or scheduled rows never load.
        status: WorkflowStatus.ACTIVE,
      },
    });

    if (!workflow) {
      this.logger.warn(
        `Scheduled workflow ${workflowId} not found or inactive`,
        'WorkflowSchedulerService',
      );
      await this.unscheduleWorkflow(workflowId);
      return null;
    }

    return workflow;
  }

  /**
   * Marks a canonical seeded workflow that predates the platform marker, in the same tick and
   * before its authority is resolved, so no operator step or boot ordering is involved: an
   * unmarked row is otherwise run as, or held for, a person. The reconcile rules (owner, exact
   * template hash, oldest row, unmarked) live in the reconcile util; a lost race or a failure
   * leaves the row unmarked and this tick on the existing actor rules. Self-hosted is unchanged.
   */
  private async markCanonicalSeedBeforeRun(
    workflow: ScheduledRunWorkflow & {
      id: string;
      metadata: unknown;
      templateInstantiationKey: string | null;
    },
  ): Promise<void> {
    if (!isCloudDeployment()) {
      return;
    }
    const result = await reconcileSeededWorkflowBeforeScheduledRun(
      { logger: this.logger, prisma: this.prisma },
      workflow,
    );
    if (result.status === 'marked') {
      workflow.platformSeedKey = result.platformSeedKey;
      workflow.scheduleInitiatingActor = null;
      return;
    }
    if (result.status === 'unmarked') {
      // A concurrent fire or reconcile may have marked the row (or bound an actor) after this
      // copy was read. Refresh the authority fields before they can cause a stale hold.
      const persisted = await this.prisma.workflow.findFirst({
        select: { platformSeedKey: true, scheduleInitiatingActor: true },
        where: scopedWhere(workflow.organizationId, { id: workflow.id }),
      });
      if (persisted) {
        workflow.platformSeedKey = persisted.platformSeedKey;
        workflow.scheduleInitiatingActor = persisted.scheduleInitiatingActor;
      }
    }
  }

  /**
   * Cloud runs a scheduled workflow only as the actor bound when its schedule was saved, after
   * re-reading that actor's live authority (membership, API key validity, brand access). An
   * actor who lost one of the brands the workflow was saved with holds it, the same as a paused
   * run (#14732); a workflow saved without brands is held to the actor's own when the run is
   * created. The workflow creator is never substituted. Self-hosted single-tenant keeps running as the
   * workflow owner. Anything other than a plain denial (a database outage) is rethrown to the
   * caller's handler, which logs it and leaves the schedule untouched for the next tick.
   */
  private async resolveScheduledRunAuthority(
    workflow: ScheduledRunWorkflow,
  ): Promise<ScheduledRunAuthority> {
    if (!isCloudDeployment()) {
      return { isHeld: false, userId: workflow.userId };
    }
    if (workflow.platformSeedKey) {
      // Platform authority is the seeder's, not a person's: the row must still be the exact
      // seeded template. Anything else (edited, stale, tampered, re-scoped) is a tenant
      // workflow without an actor, so it is held like any other unbound schedule.
      return isCanonicalPlatformSeed(workflow)
        ? { isHeld: false, userId: workflow.userId }
        : {
            isHeld: true,
            reason: 'platform-seed-invalid',
            userId: workflow.userId,
          };
    }
    const persisted = workflow.scheduleInitiatingActor ?? undefined;
    const hold = (
      reason: HoldReason,
      userId = workflow.userId,
    ): ScheduledRunAuthority => ({ isHeld: true, reason, userId });
    if (persisted === undefined) {
      return hold('actor-missing');
    }
    let userId: string | undefined;
    try {
      const actor = await refreshWorkflowActor(
        this.prisma,
        this.brandAccess,
        persisted,
        workflow.organizationId,
      );
      if (!actor) {
        return hold('actor-missing');
      }
      userId = actor.userId;
      if (workflow.brandId) {
        await this.brandAccess.assert(actor, workflow.brandId, this.prisma);
      }
      const limit = await this.brandAccess.memberBrandLimit(actor);
      const savedWith =
        readStoredBrandLimit(workflow.currentVersion?.graph)?.brandIds ?? [];
      const hasLostBrand =
        limit !== undefined &&
        (limit.brandIds.length === 0 ||
          savedWith.some((brandId) => !limit.brandIds.includes(brandId)));
      return hasLostBrand
        ? hold('brand-lost', userId)
        : { isHeld: false, userId };
    } catch (error: unknown) {
      if (error instanceof ForbiddenException) {
        // Known by now means a live member without the workflow's brand.
        return userId ? hold('brand-lost', userId) : hold('actor-denied');
      }
      throw error;
    }
  }

  /**
   * Pauses a schedule whose actor is missing or no longer authorized, keeping the cron and
   * timezone so a person can re-enable it (which binds them), and drops the queued job. A
   * platform-marked row that no longer matches its template also loses the marker, so it is
   * an ordinary tenant workflow from here on.
   */
  private async holdScheduledWorkflow(
    workflowId: string,
    organizationId: string,
    reason: HoldReason,
    platformSeedKey: string | null,
  ): Promise<void> {
    await this.prisma.workflow.update({
      data: {
        isScheduleEnabled: false,
        scheduleInitiatingActor: Prisma.DbNull,
        ...(reason === 'platform-seed-invalid'
          ? { platformSeedKey: null }
          : {}),
      },
      where: scopedWhere(organizationId, { id: workflowId }),
    });
    await this.unscheduleWorkflow(workflowId);

    this.logger.warn(
      this.describeHold(workflowId, reason, platformSeedKey),
      'WorkflowSchedulerService',
    );
  }

  /**
   * Leaves a failed run with the reason, so the pause shows in the workflow's
   * run list and raises the usual failure alert. Once: the schedule is off.
   */
  private async recordPausedSchedule(
    held: HeldScheduledRun,
    scheduledFireJobId?: string,
  ): Promise<void> {
    const { organizationId, workflowId, workflowVersionId } = held;
    if (!workflowVersionId) {
      return;
    }
    const execution = await retryConnectionAcquisition(() =>
      this.workflowExecutionsService.createExecution(
        held.userId,
        organizationId,
        {
          metadata: { scheduledFireJobId, triggeredBy: 'schedule' },
          trigger: WorkflowExecutionTrigger.SCHEDULED,
          workflowId,
          workflowVersionId,
        },
      ),
    );
    await retryConnectionAcquisition(() =>
      this.workflowExecutionsService.completeExecution(
        execution.id,
        organizationId,
        `The schedule of “${held.workflowLabel}” was paused: ${PAUSED_SCHEDULE_REASONS[held.heldBecause]}`,
        { isSchedulePause: true },
      ),
    );
  }

  private describeHold(
    workflowId: string,
    reason: HoldReason,
    platformSeedKey: string | null,
  ): string {
    switch (reason) {
      case 'actor-missing':
        return `Scheduled workflow ${workflowId} held: no authenticated actor is bound to its schedule. Re-enable the schedule to bind it.`;
      case 'platform-seed-invalid':
        return `Scheduled workflow ${workflowId} held: it no longer matches its seeded platform template ${platformSeedKey ?? 'unknown'}, so it needs an authenticated actor. Re-enable the schedule to bind it.`;
      case 'brand-lost':
        return `Scheduled workflow ${workflowId} held: the actor bound to its schedule no longer has access to one of its brands.`;
      default:
        return `Scheduled workflow ${workflowId} held: the actor bound to its schedule no longer has access. Re-enable the schedule to bind it.`;
    }
  }

  private isMissingInputValue(value: unknown): boolean {
    return (
      value === undefined ||
      value === null ||
      (typeof value === 'string' && value.trim().length === 0)
    );
  }

  /**
   * Get default input values for a workflow
   */
  private getDefaultInputValues(
    workflow: WorkflowDocument,
  ): Record<string, unknown> {
    const defaults: Record<string, unknown> = {};

    if (workflow.inputVariables) {
      for (const variable of workflow.inputVariables) {
        if (variable.defaultValue !== undefined) {
          defaults[variable.key] = variable.defaultValue;
        }
      }
    }

    return defaults;
  }

  private getMissingRequiredInputKeys(
    workflow: WorkflowDocument,
    inputValues: Record<string, unknown>,
  ): string[] {
    return (workflow.inputVariables ?? [])
      .filter((variable) => {
        if (!variable.required) {
          return false;
        }

        return this.isMissingInputValue(inputValues[variable.key]);
      })
      .map((variable) => variable.key);
  }

  /**
   * Update workflow schedule.
   *
   * The single shared schedule-mutation contract (UI PATCH, agent tool, MCP,
   * brand publishing defaults all converge here): the cadence and timezone are
   * validated before persistence and scheduler registration failures surface
   * to the caller instead of logging silently.
   *
   * `principal` is the authenticated user or API key that is configuring the
   * schedule. It is persisted server-side as `scheduleInitiatingActor` while the
   * schedule is set and enabled, and rewritten on every such save. A cleared or
   * paused schedule, or a caller that supplies no principal, clears the binding
   * so no previous owner's authority survives a reconfiguration.
   */
  async updateSchedule(
    workflowId: string,
    organizationId: string,
    schedule: string | null,
    timezone: string = 'UTC',
    isEnabled: boolean = true,
    principal?: WorkflowSchedulePrincipal | null,
  ): Promise<WorkflowDocument | null> {
    const existing = await this.prisma.workflow.findFirst({
      select: {
        brandId: true,
        currentVersion: { select: { contentHash: true, graph: true } },
        id: true,
        platformSeedKey: true,
      },
      where: scopedWhere(organizationId, { id: workflowId }),
    });

    if (!existing) {
      return null;
    }

    if (schedule) {
      // The timezone is half of the schedule: an unknown IANA zone would only
      // explode later inside the scheduler, so reject it up front with the
      // field the user actually got wrong.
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

    // A schedule save on a canonical seeded platform workflow keeps it platform-owned and
    // actor-less, so the saver's identity never reaches the platform run. A marker that no
    // longer matches its template is dropped here and the saver is bound like any tenant.
    const isPlatformSeed = isCanonicalPlatformSeed(existing);

    // Every run needs a brand at admission, so a schedule on a workflow with
    // none would fail daily with "Workflow generation brand is unavailable".
    if (
      schedule &&
      isEnabled &&
      !isPlatformSeed &&
      hasStoredWorkflowGenerationBrandSource(
        existing.brandId,
        existing.currentVersion?.graph,
      ) === false
    ) {
      throw new BadRequestException(
        'Choose a brand for this workflow before scheduling it. Scheduled runs need a brand and fail without one.',
      );
    }
    const initiatingActor = isPlatformSeed
      ? null
      : resolveScheduleInitiatingActor({
          isEnabled,
          organizationId,
          principal,
          schedule,
        });

    const workflow = await this.prisma.workflow.update({
      data: {
        isScheduleEnabled: isEnabled && !!schedule,
        ...(existing.platformSeedKey && !isPlatformSeed
          ? { platformSeedKey: null }
          : {}),
        schedule,
        scheduleInitiatingActor:
          toScheduleInitiatingActorWrite(initiatingActor),
        timezone,
      },
      include: { currentVersion: true },
      where: scopedWhere(organizationId, { id: workflowId }),
    });

    const workflowDocument = toWorkflowDocument(workflow);

    if (schedule && isEnabled) {
      // No try/catch: a failed registration on the save path must reach the
      // caller (the boot-sync path in scheduleWorkflow keeps its own catch).
      await this.workflowExecutionQueueService.upsertWorkflowScheduler({
        cronExpression: schedule,
        timezone: timezone || 'UTC',
        workflowId,
      });

      this.logger.log(
        `Scheduled workflow ${workflowId} with cron: ${schedule}`,
        'WorkflowSchedulerService',
      );
    } else {
      await this.unscheduleWorkflow(workflowId);
    }

    return workflowDocument;
  }
}
