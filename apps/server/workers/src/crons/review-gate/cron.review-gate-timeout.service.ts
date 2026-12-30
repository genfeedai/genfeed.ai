import { WorkflowExecutionQueueService } from '@api/collections/workflows/services/workflow-execution-queue.service';
import { WorkflowExecutorService } from '@api/collections/workflows/services/workflow-executor.service';
import { MAX_FOR_EACH_ITEMS } from '@api/collections/workflows/system-workflow-for-each.util';
import { SystemWorkflowRunnerService } from '@api/collections/workflows/system-workflow-runner.service';
import { WorkflowExecutionTrigger } from '@genfeedai/contracts';
import { SystemWorkflowDispatchClass } from '@genfeedai/contracts/queue';
import { Injectable, type OnModuleInit } from '@nestjs/common';
import {
  buildReviewGateTimeoutResolveDefinition,
  buildReviewGateTimeoutSweepDefinition,
  REVIEW_GATE_TIMEOUT_ACTION_IDS,
} from '@workers/crons/review-gate/review-gate-timeout-workflow-definition';
import { sweepExpiryMs } from '@workers/scheduling/sweep-expiry.util';

const MS_PER_HOUR = 60 * 60 * 1000;
const REVIEW_GATE_SWEEP_INTERVAL_MS = 15 * 60 * 1000;
const SYSTEM_MAINTENANCE_PRINCIPAL_ID = 'genfeed-public-tools';

type ReviewGateTimeoutSweepRequest = {
  /** The last run of the page before; absent on the first page. */
  afterId?: string;
  requestedAt: string;
};

type ReviewGateTimeoutRequest = {
  executionId: string;
  nodeId: string;
  organizationId: string;
  workflowId: string;
};

@Injectable()
export class CronReviewGateTimeoutService implements OnModuleInit {
  constructor(
    private readonly executorService: WorkflowExecutorService,
    private readonly systemWorkflowRunner: SystemWorkflowRunnerService,
    private readonly workflowQueue: WorkflowExecutionQueueService,
  ) {}

  onModuleInit(): void {
    this.systemWorkflowRunner.registerAction(
      REVIEW_GATE_TIMEOUT_ACTION_IDS.DISCOVER,
      async ({ context, input }) => {
        // A maintenance step: only the registered sweep runs it.
        if (context.organizationId !== SYSTEM_MAINTENANCE_PRINCIPAL_ID) {
          throw new Error(
            `${REVIEW_GATE_TIMEOUT_ACTION_IDS.DISCOVER} runs for the maintenance sweep only`,
          );
        }
        return this.discoverPage(
          input.request as ReviewGateTimeoutSweepRequest,
        );
      },
    );
    this.systemWorkflowRunner.registerAction(
      REVIEW_GATE_TIMEOUT_ACTION_IDS.RESOLVE,
      ({ context, input }) => {
        const request = input.request as ReviewGateTimeoutRequest;
        // The sweep starts each resolution as the gate's own organization.
        if (request.organizationId !== context.organizationId) {
          throw new Error(
            `${REVIEW_GATE_TIMEOUT_ACTION_IDS.RESOLVE} may only act for the workflow's own organization`,
          );
        }
        return this.executorService.resolveTimedOutReviewGate(
          request.workflowId,
          request.executionId,
          context.organizationId,
          request.nodeId,
        );
      },
    );
    this.systemWorkflowRunner.registerWorkflow(
      buildReviewGateTimeoutSweepDefinition(),
    );
    this.systemWorkflowRunner.registerWorkflow(
      buildReviewGateTimeoutResolveDefinition(),
    );
  }

  /**
   * Auto-resolves review gates whose reviewer timeout has elapsed. Fired every
   * 15 minutes by the platform BullMQ schedule. Each resolution is
   * recorded as a system workflow execution for tenant-visible provenance;
   * a tick with no timed-out gate queues nothing.
   */
  async resolveTimedOutReviewGates(): Promise<void> {
    const now = Date.now();
    // Cheap discovery first: an empty tick must not persist an execution row
    // (#5634).
    if ((await this.findTimedOutGates(now)).length === 0) {
      return;
    }
    const definition = buildReviewGateTimeoutSweepDefinition();
    await this.workflowQueue.queueSystemWorkflow(
      {
        actionType: definition.canonicalId,
        canonicalId: definition.canonicalId,
        inputValues: { request: { requestedAt: new Date(now).toISOString() } },
        organizationId: SYSTEM_MAINTENANCE_PRINCIPAL_ID,
        source: 'review_gate_timeout_sweep',
        trigger: WorkflowExecutionTrigger.SCHEDULED,
        userId: SYSTEM_MAINTENANCE_PRINCIPAL_ID,
      },
      `review-gate-timeout-sweep-${Math.floor(now / REVIEW_GATE_SWEEP_INTERVAL_MS)}`,
      {
        attempts: 3,
        dispatchClass: SystemWorkflowDispatchClass.BACKGROUND,
        expireAfterMs: sweepExpiryMs(REVIEW_GATE_SWEEP_INTERVAL_MS),
      },
    );
  }

  /**
   * One page of expired gates, and the request for the page after it when there
   * is one. Ordered by run id, so gates resolved in between move no page.
   */
  private async discoverPage({
    afterId,
    requestedAt,
  }: ReviewGateTimeoutSweepRequest): Promise<{
    continuations: ReviewGateTimeoutSweepRequest[];
    items: ReviewGateTimeoutRequest[];
  }> {
    const waiting = (await this.findTimedOutGates(Date.now()))
      .filter((gate) => !afterId || gate.executionId > afterId)
      .sort((left, right) => (left.executionId < right.executionId ? -1 : 1));
    const items = waiting.slice(0, MAX_FOR_EACH_ITEMS);
    const last = items.at(-1);
    return {
      continuations:
        last && waiting.length > items.length
          ? [{ afterId: last.executionId, requestedAt }]
          : [],
      items,
    };
  }

  private async findTimedOutGates(
    now: number,
  ): Promise<ReviewGateTimeoutRequest[]> {
    const pending =
      await this.executorService.findPendingReviewGateExecutions();
    return pending.flatMap((gate) => {
      const requestedAtMs = new Date(gate.requestedAt).getTime();
      if (
        !Number.isFinite(requestedAtMs) ||
        requestedAtMs + gate.timeoutHours * MS_PER_HOUR > now
      ) {
        return [];
      }
      return [
        {
          executionId: gate.executionId,
          nodeId: gate.nodeId,
          organizationId: gate.organizationId,
          workflowId: gate.workflowId,
        } satisfies ReviewGateTimeoutRequest,
      ];
    });
  }
}
