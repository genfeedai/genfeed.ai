import { AutonomousProducerInstallService } from '@api/collections/workflows/autonomous-producers/autonomous-producer-install.service';
import { isContentEngineOptedIn } from '@api/collections/workflows/autonomous-producers/content-engine-opt-in.util';
import type { WorkflowSchedulerService } from '@api/collections/workflows/services/workflow-scheduler.service';
import {
  computeNextRunAtOrThrow,
  isSchedulableTimezone,
} from '@api/collections/workflows/utils/cron-schedule.util';
import {
  resolveScheduleInitiatingActor,
  toScheduleInitiatingActorWrite,
  type WorkflowSchedulePrincipal,
} from '@api/collections/workflows/utils/workflow-schedule-actor.util';
import { scopedWhere } from '@api/index';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';

type DefaultRecurringContentType = 'image' | 'newsletter' | 'post';

type DefaultRecurringScheduleConfig = {
  cronExpression: string;
  isEnabled: boolean;
  timezone: string;
};

type UpdateDefaultRecurringScheduleOptions = {
  isSchedulerRequired?: boolean;
  /**
   * The authenticated user or API key that saved the schedule. An enabled
   * schedule is bound to it. Leave it out for a system path with no
   * authenticated caller: the schedules are then saved unbound, which Cloud
   * holds until a person re-enables them.
   */
  principal?: WorkflowSchedulePrincipal;
};

const DEFAULT_RECURRING_SCHEDULE = '0 8 * * *';
const DEFAULT_RECURRING_TIMEZONE = 'UTC';

@Traced()
@Injectable()
export class DefaultRecurringContentService {
  private readonly logContext = 'DefaultRecurringContentService';

  constructor(
    private readonly prisma: PrismaService,
    private readonly logger: LoggerService,
    private readonly moduleRef: ModuleRef,
    private readonly autonomousProducerInstallService: AutonomousProducerInstallService,
  ) {}

  /**
   * Moves the default recurring workflows a brand already has onto its saved
   * schedule. Nothing creates these workflows any more; brands keep the ones
   * they were given.
   */
  async updateScheduleFromAgentConfig(
    organizationId: string,
    brandId: string,
    agentConfig: unknown,
    options: UpdateDefaultRecurringScheduleOptions = {},
  ): Promise<void> {
    const scheduleConfig = this.resolveScheduleConfig(agentConfig);
    const workflowSchedulerService =
      await this.resolveWorkflowSchedulerService();
    if (!workflowSchedulerService && options.isSchedulerRequired !== false) {
      throw new Error('Workflow scheduler service is unavailable');
    }
    const workflows = await this.prisma.workflow.findMany({
      orderBy: { createdAt: 'desc' },
      select: { id: true, metadata: true },
      // defaultRecurringBrandId never comes from client-supplied workflow
      // payloads: scoping on it keeps this sweep off user-authored workflows
      // whose free-form metadata happens to resemble a default marker.
      where: scopedWhere(organizationId, {
        brandId,
        defaultRecurringBrandId: brandId,
      }),
    });

    for (const workflow of workflows) {
      const contentType = this.readWorkflowContentType(
        workflow.metadata as Record<string, unknown> | undefined,
      );
      if (!contentType) {
        continue;
      }

      if (workflowSchedulerService) {
        await workflowSchedulerService.updateSchedule(
          workflow.id,
          organizationId,
          scheduleConfig.cronExpression,
          scheduleConfig.timezone,
          scheduleConfig.isEnabled,
          options.principal,
        );
      } else {
        // Degraded path: schedule columns are written without BullMQ
        // registration; WorkflowSchedulerService.onModuleInit reconciles them
        // on the next API boot.
        this.logger.warn(
          `${this.logContext} scheduler unavailable; wrote schedule columns for workflow ${workflow.id} without BullMQ registration`,
        );
        await this.prisma.workflow.update({
          data: {
            isScheduleEnabled: scheduleConfig.isEnabled,
            schedule: scheduleConfig.cronExpression,
            scheduleInitiatingActor: toScheduleInitiatingActorWrite(
              resolveScheduleInitiatingActor({
                isEnabled: scheduleConfig.isEnabled,
                organizationId,
                principal: options.principal,
                schedule: scheduleConfig.cronExpression,
              }),
            ),
            timezone: scheduleConfig.timezone,
          },
          where: scopedWhere(organizationId, { id: workflow.id }),
        });
      }
    }
  }

  /**
   * Turning the content engine on is its explicit opt-in: install its
   * workflow so it runs without a manual catalog step. Only an authenticated
   * caller opts in; system writes (no principal) never install, and a config
   * that was already opted in does not reinstall.
   */
  async installContentEngineOnOptIn(input: {
    organizationId: string;
    previousAgentConfig: unknown;
    principal?: WorkflowSchedulePrincipal | null;
    updatedAgentConfig: unknown;
  }): Promise<void> {
    if (
      !input.principal ||
      isContentEngineOptedIn(input.previousAgentConfig) ||
      !isContentEngineOptedIn(input.updatedAgentConfig)
    ) {
      return;
    }
    await this.autonomousProducerInstallService.installOnOptIn({
      organizationId: input.organizationId,
      principal: input.principal,
      producer: 'contentEngine',
    });
  }

  private resolveScheduleConfig(
    agentConfig: unknown,
  ): DefaultRecurringScheduleConfig {
    const config =
      agentConfig !== null && typeof agentConfig === 'object'
        ? (agentConfig as Record<string, unknown>)
        : {};
    const schedule =
      config.schedule !== null && typeof config.schedule === 'object'
        ? (config.schedule as Record<string, unknown>)
        : {};
    const configuredCron =
      typeof schedule.cronExpression === 'string'
        ? schedule.cronExpression.trim()
        : '';

    const configuredTimezone =
      typeof schedule.timezone === 'string' ? schedule.timezone.trim() : '';

    // A stored timezone can predate validation, or come from a brand copied
    // between environments. `WorkflowSchedulerService` throws on an unknown
    // IANA zone, which would take down every default recurring workflow for
    // the brand — fall back to UTC instead, and validate the cron in the zone
    // it will actually run in rather than in a hardcoded 'UTC'.
    const timezone = isSchedulableTimezone(configuredTimezone)
      ? configuredTimezone
      : DEFAULT_RECURRING_TIMEZONE;

    return {
      cronExpression: this.isValidCronExpression(configuredCron, timezone)
        ? configuredCron
        : DEFAULT_RECURRING_SCHEDULE,
      isEnabled:
        typeof schedule.enabled === 'boolean' ? schedule.enabled : false,
      timezone,
    };
  }

  private isValidCronExpression(
    cronExpression: string,
    timezone: string,
  ): boolean {
    if (!cronExpression) {
      return false;
    }

    try {
      computeNextRunAtOrThrow(cronExpression, timezone);
      return true;
    } catch {
      return false;
    }
  }

  private async resolveWorkflowSchedulerService(): Promise<WorkflowSchedulerService | null> {
    try {
      // Deferred import: a top-level value import of the scheduler closes the
      // brands -> workflows -> newsletters -> brands module cycle and crashes
      // API bootstrap ("Cannot access 'BrandsService' before initialization").
      const { WorkflowSchedulerService: schedulerServiceClass } = await import(
        '@api/collections/workflows/services/workflow-scheduler.service'
      );
      return this.moduleRef.get(schedulerServiceClass, { strict: false });
    } catch {
      return null;
    }
  }

  private readWorkflowContentType(
    metadata: Record<string, unknown> | undefined,
  ): DefaultRecurringContentType | null {
    const defaultRecurringContent = metadata?.defaultRecurringContent;
    if (
      !defaultRecurringContent ||
      typeof defaultRecurringContent !== 'object'
    ) {
      return null;
    }

    const contentType = (defaultRecurringContent as { contentType?: unknown })
      .contentType;
    return contentType === 'post' ||
      contentType === 'newsletter' ||
      contentType === 'image'
      ? contentType
      : null;
  }
}
