import { SystemWorkflowRunnerService } from '@api/collections/workflows/system-workflow-runner.service';
import { CacheService } from '@api/services/cache/cache.service';
import type { ActionAdmission } from '@genfeedai/workflows/engine';
import { describe, expect, it, vi } from 'vitest';

function request(actionId: string, parameters: Record<string, unknown> = {}) {
  return {
    actionId,
    context: {
      executionId: 'execution',
      organizationId: 'tenant',
      runId: 'run',
      userId: 'actor',
      workflowId: 'workflow',
      workflowVersionId: 'version',
    },
    inputs: new Map<string, unknown>(),
    node: {
      config: { actionId, parameters },
      id: actionId,
      inputs: [],
      label: actionId,
      type: 'genfeedAction',
    },
  };
}

/** The admission the runner installs, over a cache it looks up on use. */
function installedAdmission(): ActionAdmission {
  const useActionAdmission = vi.fn();
  const adapter = { registerExecutor: vi.fn(), useActionAdmission };
  const cached = new Map<string, unknown>();
  const cache = {
    get: async (key: string) => cached.get(key) ?? null,
    set: async (key: string, value: unknown) => {
      cached.set(key, value);
      return true;
    },
  };
  const runner = new SystemWorkflowRunnerService(
    {
      workflowExecution: { findFirst: vi.fn().mockResolvedValue(null) },
    } as never,
    {
      get: (token: unknown) => (token === CacheService ? cache : adapter),
    } as never,
  );
  runner.onModuleInit();
  return useActionAdmission.mock.calls[0]?.[0] as ActionAdmission;
}

describe('SystemWorkflowRunnerService action admission', () => {
  it('starts a child with the record this execution discovered, and no other', async () => {
    const admit = installedAdmission();
    const record = { campaignId: 'campaign-1' };
    const fanOut = (items: unknown[]) =>
      admit(
        request('workflow.for-each', {
          childWorkflowId: 'campaign.reply.process-pending-targets',
          itemInputKey: 'request',
          items,
        }),
      );

    const observe = await admit(request('campaign.dispatch.discover'));
    await observe?.({ dmItems: [], replyItems: [record] });

    await expect(fanOut([record])).resolves.toBeUndefined();
    await expect(fanOut([{ campaignId: 'campaign-2' }])).rejects.toThrow(
      'with these items',
    );
  });
});
