import {
  createEnqueueHarness,
  enqueueDefinition,
} from '@api/collections/workflows/fixtures/system-workflow-enqueue.fixture';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { beforeEach, describe, expect, it } from 'vitest';

interface Run {
  idempotencyKey: string | null;
  id: string;
  organizationId: string;
  result: Record<string, unknown>;
  status: string;
}

interface RunFilter {
  id: string;
  result?: { equals: number; path: string[] };
  status?: string | { in: string[] };
}

const ids = { organizationId: 'org', userId: 'user', workflowId: 'workflow' };

/** The run table: one row per idempotency key, and filtered updates. */
function createRunTable() {
  const runs = new Map<string, Run>();
  const insert = (data: Omit<Run, 'id'>) => {
    const run = { ...data, id: `run-${runs.size + 1}` };
    runs.set(run.id, run);
    return run;
  };
  const matches = (run: Run, where: RunFilter) =>
    run.id === where.id &&
    (typeof where.status !== 'object'
      ? where.status === undefined || run.status === where.status
      : where.status.in.includes(run.status)) &&
    (!where.result || run.result[where.result.path[0]] === where.result.equals);
  // One transaction at a time, as a row written by both would force.
  let last: Promise<unknown> = Promise.resolve();
  const prisma = {
    $transaction: (work: (client: unknown) => Promise<unknown>) => {
      const next = last.then(() => work(prisma));
      last = next.catch(() => undefined);
      return next;
    },
    workflow: { findFirst: async () => null },
    workflowExecution: {
      create: async ({ data }: { data: Omit<Run, 'id'> }) => insert(data),
      findFirst: async ({ where }: { where: { id: string } }) => {
        const run = runs.get(where.id);
        return run ? { ...run, workflow: { metadata: null } } : null;
      },
      updateMany: async ({
        data,
        where,
      }: {
        data: Partial<Run>;
        where: RunFilter;
      }) => {
        const run = runs.get(where.id);
        if (!run || !matches(run, where)) return { count: 0 };
        Object.assign(run, data);
        return { count: 1 };
      },
      upsert: async ({ create }: { create: Omit<Run, 'id'> }) =>
        [...runs.values()].find(
          (run) => run.idempotencyKey === create.idempotencyKey,
        ) ?? insert(create),
    },
    workflowVersion: { findFirst: async () => null },
  };
  return { prisma, runs };
}

describe('a system run that could not be queued', () => {
  let table: ReturnType<typeof createRunTable>;
  let harness: ReturnType<typeof createEnqueueHarness>;
  const statuses = () => [...table.runs.values()].map((run) => run.status);

  beforeEach(() => {
    table = createRunTable();
    harness = createEnqueueHarness(asPrismaService(table.prisma), ids);
    harness.runner.registerWorkflow(enqueueDefinition);
  });

  it('stays live when another submit of it already queued it', async () => {
    const submits = [harness.submit('key'), harness.submit('key')];
    const [first, second] = await harness.queueing(2);
    first.accept();
    await submits[0];
    second.fail();

    await expect(submits[1]).resolves.toMatchObject({
      error: 'queue unavailable',
    });
    expect(statuses()).toEqual(['PENDING']);
    expect(harness.releasedHolds).toEqual([]);
  });

  it('stays live while another submit of it is still queueing', async () => {
    const submits = [harness.submit('key'), harness.submit('key')];
    const [first, second] = await harness.queueing(2);
    second.fail();
    await submits[1];
    expect(statuses()).toEqual(['PENDING']);

    first.accept();
    await expect(submits[0]).resolves.toMatchObject({ executionId: 'run-1' });
    expect(statuses()).toEqual(['PENDING']);
    expect(harness.releasedHolds).toEqual([]);
  });

  it('fails once, releasing its hold, when no submit queued it', async () => {
    const submits = [harness.submit('key'), harness.submit('key')];
    const [first, second] = await harness.queueing(2);
    first.fail();
    second.fail();
    await Promise.all(submits);

    expect(statuses()).toEqual(['FAILED']);
    expect(harness.releasedHolds).toEqual(['run-1']);
  });

  it('fails when its only submit has no key', async () => {
    const submit = harness.submit();
    const [only] = await harness.queueing(1);
    only.fail();
    await submit;

    expect(statuses()).toEqual(['FAILED']);
    expect(harness.releasedHolds).toEqual(['run-1']);
  });

  it('is left alone once a worker has started it', async () => {
    const submit = harness.submit('key');
    const [only] = await harness.queueing(1);
    for (const run of table.runs.values()) run.status = 'RUNNING';
    only.fail();
    await submit;

    expect(statuses()).toEqual(['RUNNING']);
    expect(harness.releasedHolds).toEqual([]);
  });
});
