import {
  toRunNowRequestId,
  toScheduledFireRequestId,
} from '@api/collections/scheduled-conversations/utils/scheduled-turn-request-id.util';
import {
  resolveRunBrandLimit,
  runUnderStoredBrandLimit,
} from '@api/collections/workflow-executions/services/run-brand-limit.util';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { WorkflowExecutionTrigger } from '@genfeedai/contracts';

/** The workflow version was last saved by a key limited to `brand-1`. */
const prisma = {
  workflowVersion: {
    findFirst: async () => ({ graph: { brandLimit: ['brand-1'] } }),
  },
} as unknown as PrismaService;

/** A manual run started while the given stored run is executing. */
function limitOfManualRunInside(outer: {
  inputValues?: Record<string, unknown>;
  trigger: WorkflowExecutionTrigger;
}) {
  const executions = { findOne: async () => outer };
  return runUnderStoredBrandLimit(
    executions as never,
    { executionId: 'outer-1', organizationId: 'org-1' },
    () =>
      resolveRunBrandLimit(prisma, 'org-1', {
        trigger: WorkflowExecutionTrigger.MANUAL,
        workflowId: 'workflow-1',
        workflowVersionId: 'version-1',
      }),
  );
}

describe('the brand limit of a manual run started by another run', () => {
  it.each([
    {
      name: 'a scheduled run',
      outer: { trigger: WorkflowExecutionTrigger.SCHEDULED },
    },
    {
      name: 'an event run',
      outer: { trigger: WorkflowExecutionTrigger.EVENT },
    },
    {
      name: 'an agent turn nobody asked for',
      outer: {
        inputValues: { request: { source: 'proactive' } },
        trigger: WorkflowExecutionTrigger.API,
      },
    },
    {
      name: "a scheduled conversation's fire",
      outer: {
        inputValues: {
          request: {
            clientRequestId: toScheduledFireRequestId('schedule-1', 'job-1'),
          },
        },
        trigger: WorkflowExecutionTrigger.API,
      },
    },
  ])('inside $name keeps the saving key to its brands', async ({ outer }) => {
    await expect(limitOfManualRunInside(outer)).resolves.toEqual(['brand-1']);
  });

  it.each([
    {
      name: "a person's agent turn",
      outer: {
        inputValues: { request: { source: 'agent' } },
        trigger: WorkflowExecutionTrigger.API,
      },
    },
    {
      name: "a scheduled conversation's Run now",
      outer: {
        inputValues: {
          request: {
            clientRequestId: toRunNowRequestId('schedule-1', 'run-1'),
          },
        },
        trigger: WorkflowExecutionTrigger.API,
      },
    },
  ])('inside $name follows that person', async ({ outer }) => {
    await expect(limitOfManualRunInside(outer)).resolves.toBeUndefined();
  });
});
