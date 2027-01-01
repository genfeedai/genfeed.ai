import { AGENT_CONVERSATION_WORKFLOW_IDS } from '@api/collections/workflows/services/agent-runtime-workflow-definitions';
import type { ActivityRecorderService } from '@api/services/activity-recording/activity-recorder.service';
import type { AgentWakeInput } from '@api/services/activity-recording/activity-recording.types';
import type { AgentThreadSnapshotDocument } from '@api/services/agent-threading/schemas/agent-thread-snapshot.schema';
import { AgentRunWakeService } from '@api/services/agent-threading/services/agent-run-wake.service';
import {
  createInMemoryPrisma,
  createInMemoryTables,
} from '@api/shared/testing/in-memory-tables';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { describe, expect, it, vi } from 'vitest';

vi.unmock('@genfeedai/prisma');

const ORG = 'org-1';
const USER = 'user-1';
const RUN = 'run-1';
const THREAD = 'thread-1';

const snapshot = (
  fields: Partial<AgentThreadSnapshotDocument> = {},
): AgentThreadSnapshotDocument =>
  ({
    pendingApprovals: [],
    pendingInputRequests: [],
    ...fields,
  }) as AgentThreadSnapshotDocument;

const running = { activeRun: { runId: RUN, status: 'running' } };
const completed = { activeRun: { runId: RUN, status: 'completed' } };
const question = (requestId: string, runId = RUN) => ({
  createdAt: '2026-12-31T10:00:00.000Z',
  options: [],
  prompt: 'Which brand?',
  requestId,
  runId,
  title: 'Brand',
});
const plan = (awaitingApproval: boolean, updatedAt = 'first') => ({
  awaitingApproval,
  createdAt: 'first',
  id: 'plan-1',
  updatedAt,
});

function setup(
  options: {
    agentOrganizationId?: string;
    channel?: string;
    recorderFails?: boolean;
  } = {},
) {
  const tables = createInMemoryTables({});
  tables.insert('workflowExecution', {
    canonicalId: AGENT_CONVERSATION_WORKFLOW_IDS[0],
    id: RUN,
    organizationId: ORG,
    result: {
      inputValues: {
        request: {
          generationEntry: {
            channel: options.channel ?? 'mcp',
            attribution:
              options.channel === 'web' ? 'client_reported' : 'server_verified',
          },
        },
      },
    },
    threadId: THREAD,
    userId: USER,
  });
  tables.insert('agentWakeTarget', {
    id: 'agent-1',
    organizationId: options.agentOrganizationId ?? ORG,
    userId: USER,
  });
  const wakes: AgentWakeInput[] = [];
  const logger = createMockLogger();
  const service = new AgentRunWakeService(
    asPrismaService(createInMemoryPrisma(tables) as object),
    {
      wakeAgent: async (input: AgentWakeInput) => {
        if (options.recorderFails) throw new Error('database is down');
        wakes.push(input);
      },
    } as unknown as ActivityRecorderService,
    logger,
  );
  const change = async (
    before: Partial<AgentThreadSnapshotDocument>,
    after: Partial<AgentThreadSnapshotDocument>,
  ) => {
    await service.wakeIfNeeded({
      after: snapshot(after),
      before: snapshot(before),
      organizationId: ORG,
      threadId: THREAD,
    });
    return wakes.splice(0);
  };
  return { change, logger };
}

describe('AgentRunWakeService', () => {
  it.each(['completed', 'failed'] as const)(
    'wakes the agent once when its run %s',
    async (status) => {
      const { change } = setup();
      const after = { activeRun: { runId: RUN, status } };

      await expect(change(running, after)).resolves.toEqual([
        {
          deduplicationKey: `agent-wake/${RUN}/${status}`,
          organizationId: ORG,
          runId: RUN,
          status,
          threadId: THREAD,
          userId: USER,
        },
      ]);
      await expect(change(after, after)).resolves.toEqual([]);
    },
  );

  it('wakes for each new question, and never says a waiting run finished', async () => {
    const { change } = setup();
    const asked = { ...running, pendingInputRequests: [question('q-1')] };

    await expect(change(running, asked)).resolves.toEqual([
      expect.objectContaining({
        deduplicationKey: `agent-wake/${RUN}/question/q-1`,
        status: 'awaiting_input',
      }),
    ]);
    await expect(change(asked, { ...asked, ...completed })).resolves.toEqual(
      [],
    );
    await expect(
      change(running, {
        ...running,
        pendingInputRequests: [question('q-2', 'someone-elses-run')],
      }),
    ).resolves.toEqual([]);
  });

  it('wakes again when a plan that was sent back waits again', async () => {
    const { change } = setup();
    const first = { ...running, latestProposedPlan: plan(true) };
    const sentBack = { ...running, latestProposedPlan: plan(false) };
    const second = { ...running, latestProposedPlan: plan(true, 'second') };

    const wakes = [
      ...(await change(running, first)),
      ...(await change(first, { ...first, ...completed })),
      ...(await change(sentBack, second)),
    ];

    expect(wakes.map((wake) => wake.status)).toEqual([
      'awaiting_confirmation',
      'awaiting_confirmation',
    ]);
    expect(new Set(wakes.map((wake) => wake.deduplicationKey)).size).toBe(2);
  });

  it('wakes nobody for a run started in the app', async () => {
    const { change } = setup({ channel: 'web' });
    await expect(change(running, completed)).resolves.toEqual([]);
  });

  it('ignores an agent connected in another organization', async () => {
    const { change } = setup({ agentOrganizationId: 'org-2' });
    await expect(change(running, completed)).resolves.toEqual([]);
  });

  it('never fails the event being recorded', async () => {
    const { change, logger } = setup({ recorderFails: true });
    await expect(change(running, completed)).resolves.toEqual([]);
    expect(logger.warn).toHaveBeenCalled();
  });
});
