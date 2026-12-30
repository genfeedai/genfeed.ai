import {
  type StreakMaintenanceEvaluation,
  type StreakMaintenanceRequest,
  type StreakRecordMaintenanceRequest,
  StreaksService,
} from '@api/collections/streaks/services/streaks.service';
import { WorkflowExecutionQueueService } from '@api/collections/workflows/services/workflow-execution-queue.service';
import { SystemWorkflowRunnerService } from '@api/collections/workflows/system-workflow-runner.service';
import { WorkflowExecutionTrigger } from '@genfeedai/contracts';
import { SystemWorkflowDispatchClass } from '@genfeedai/contracts/queue';
import { Injectable, type OnModuleInit } from '@nestjs/common';
import {
  buildStreakOrganizationWorkflowDefinition,
  buildStreakRecordWorkflowDefinition,
  buildStreakSweepWorkflowDefinition,
  STREAK_MAINTENANCE_ACTION_IDS,
} from '@workers/crons/streaks/streak-maintenance-workflow-definition';

const SYSTEM_MAINTENANCE_PRINCIPAL_ID = 'genfeed-public-tools';

type StreakSweepRequest = {
  /** The last organization of the page before; absent on the first page. */
  afterId?: string;
  referenceDate: string;
};

@Injectable()
export class CronStreaksService implements OnModuleInit {
  constructor(
    private readonly streaksService: StreaksService,
    private readonly systemWorkflowRunner: SystemWorkflowRunnerService,
    private readonly workflowQueue: WorkflowExecutionQueueService,
  ) {}

  onModuleInit(): void {
    this.systemWorkflowRunner.registerAction(
      STREAK_MAINTENANCE_ACTION_IDS.DISCOVER_ORGANIZATIONS,
      async ({ input }) => {
        const { afterId, referenceDate } =
          input.request as StreakSweepRequest;
        const { nextAfterId, organizationIds } =
          await this.streaksService.listStreakOrganizationIds(afterId);
        return {
          continuations: nextAfterId
            ? [
                {
                  afterId: nextAfterId,
                  referenceDate,
                } satisfies StreakSweepRequest,
              ]
            : [],
          items: organizationIds.map(
            (organizationId) =>
              ({
                organizationId,
                referenceDate,
              }) satisfies StreakMaintenanceRequest,
          ),
        };
      },
    );
    this.systemWorkflowRunner.registerAction(
      STREAK_MAINTENANCE_ACTION_IDS.DISCOVER_RECORDS,
      ({ input }) =>
        this.streaksService.discoverMaintenanceRecords(
          input.request as StreakMaintenanceRequest,
        ),
    );
    this.systemWorkflowRunner.registerAction(
      STREAK_MAINTENANCE_ACTION_IDS.EVALUATE,
      ({ input }) =>
        this.streaksService.evaluateMaintenanceRecord(
          input.request as StreakRecordMaintenanceRequest,
        ),
    );
    this.systemWorkflowRunner.registerAction(
      STREAK_MAINTENANCE_ACTION_IDS.APPLY_FREEZE,
      ({ input }) =>
        this.streaksService.applyMaintenanceFreeze(
          this.unwrapBranch(input.evaluation),
        ),
    );
    this.systemWorkflowRunner.registerAction(
      STREAK_MAINTENANCE_ACTION_IDS.BREAK,
      ({ input }) =>
        this.streaksService.breakMaintenanceStreak(
          this.unwrapBranch(input.evaluation),
        ),
    );
    this.systemWorkflowRunner.registerWorkflow(
      buildStreakSweepWorkflowDefinition(),
    );
    this.systemWorkflowRunner.registerWorkflow(
      buildStreakOrganizationWorkflowDefinition(),
    );
    this.systemWorkflowRunner.registerWorkflow(
      buildStreakRecordWorkflowDefinition(),
    );
  }

  /** Applies streak freezes and breaks per organization at 00:30 UTC. */
  async processStreaks(): Promise<void> {
    const referenceDate = new Date();
    const definition = buildStreakSweepWorkflowDefinition();
    await this.workflowQueue.queueSystemWorkflow(
      {
        actionType: definition.canonicalId,
        canonicalId: definition.canonicalId,
        inputValues: {
          request: { referenceDate: referenceDate.toISOString() },
        },
        organizationId: SYSTEM_MAINTENANCE_PRINCIPAL_ID,
        source: 'streak_maintenance_sweep',
        trigger: WorkflowExecutionTrigger.SCHEDULED,
        userId: SYSTEM_MAINTENANCE_PRINCIPAL_ID,
      },
      `streak-sweep-${referenceDate.toISOString().slice(0, 10)}`,
      {
        attempts: 3,
        dispatchClass: SystemWorkflowDispatchClass.BACKGROUND,
      },
    );
  }

  private unwrapBranch(value: unknown): StreakMaintenanceEvaluation {
    if (value && typeof value === 'object' && 'data' in value) {
      return (value as { data: StreakMaintenanceEvaluation }).data;
    }
    return value as StreakMaintenanceEvaluation;
  }
}
