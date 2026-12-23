import { WorkflowDelayResumeService } from '@api/collections/workflows/services/workflow-delay-resume.service';
import type { DelayResumeJobData } from '@api/collections/workflows/services/workflow-executor.types';
import { WORKFLOW_EXECUTION_QUEUE } from '@genfeedai/contracts/queue';
import { createMockLogger } from '@libs/logger/logger.mock';
import { ForbiddenException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';

const data = {
  delayNodeId: 'wait',
  executionId: 'run-1',
} as DelayResumeJobData;

function queueResume(input: {
  error?: Error;
  isRecorded?: boolean;
  resumeAt: Date;
}) {
  const delays: number[] = [];
  const service = new WorkflowDelayResumeService(
    {
      queueDelayedResume: async (_data, delayMs) => {
        if (input.error) throw input.error;
        delays.push(delayMs);
        return 'job';
      },
    },
    createMockLogger(),
  );
  return service
    .queueResume(
      data,
      { queueName: WORKFLOW_EXECUTION_QUEUE, resumeAt: input.resumeAt },
      input.isRecorded ?? true,
    )
    .then(() => delays);
}

describe('queueing the end of a delay (#14345)', () => {
  const past = new Date(Date.now() - 60_000);

  it('waits only for what is left of the delay', async () => {
    const [left] = await queueResume({
      resumeAt: new Date(Date.now() + 60_000),
    });

    expect(left).toBeGreaterThan(55_000);
    expect(left).toBeLessThanOrEqual(60_000);
    expect(await queueResume({ resumeAt: past })).toEqual([0]);
  });

  it('leaves a recorded pause to the sweep when the queue is out of reach', async () => {
    const error = new Error('Redis is not reachable');

    await expect(queueResume({ error, resumeAt: past })).resolves.toEqual([]);
    await expect(
      queueResume({ error, isRecorded: false, resumeAt: past }),
    ).rejects.toThrow(error);
  });

  it('fails the run when the organization may no longer use the module', async () => {
    const error = new ForbiddenException('Automation disabled');

    await expect(queueResume({ error, resumeAt: past })).rejects.toThrow(error);
  });
});
