import type { SystemWorkflowActionRequest } from '@api/collections/workflows/system-workflow-runner.service';
import { PatternExtractionWorkflowService } from '@workers/processors/api/queues/pattern-extraction/pattern-extraction-workflow.service';
import { PATTERN_EXTRACTION_ACTION_IDS } from '@workers/processors/api/queues/pattern-extraction/pattern-extraction-workflow-definition';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const ORGANIZATION_ID = 'org-1';

function writeConflict(): Error {
  const error = new Error('TransactionWriteConflict');
  error.name = 'DriverAdapterError';
  return error;
}

function buildRequest(): SystemWorkflowActionRequest {
  return {
    context: { organizationId: ORGANIZATION_ID },
    input: {
      item: {
        fingerprint: 'fingerprint-1',
        organizationId: ORGANIZATION_ID,
        privatePattern: { key: 'value' },
        sampleSize: 3,
        scoreSum: 12,
      },
    },
  } as unknown as SystemWorkflowActionRequest;
}

describe('PatternExtractionWorkflowService persist-candidate', () => {
  let persist: (
    request: SystemWorkflowActionRequest,
  ) => Promise<{ promotedPublic: boolean }>;
  let transaction: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.useFakeTimers();
    transaction = vi.fn();
    const handlers = new Map<string, unknown>();
    const workflowRunner = {
      registerAction: (id: string, handler: unknown) =>
        handlers.set(id, handler),
      registerWorkflow: vi.fn(),
    };
    const service = new PatternExtractionWorkflowService(
      { $transaction: transaction } as never,
      { upsertPattern: vi.fn() } as never,
      workflowRunner as never,
      {} as never,
      { warn: vi.fn() } as never,
    );
    service.onModuleInit();
    persist = handlers.get(
      PATTERN_EXTRACTION_ACTION_IDS.PERSIST,
    ) as typeof persist;
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('retries a driver adapter write conflict until the transaction commits', async () => {
    transaction
      .mockRejectedValueOnce(writeConflict())
      .mockRejectedValueOnce(writeConflict())
      .mockResolvedValueOnce({ promotedPublic: false });

    const result = persist(buildRequest());
    await vi.runAllTimersAsync();

    await expect(result).resolves.toEqual({ promotedPublic: false });
    expect(transaction).toHaveBeenCalledTimes(3);
  });

  it('gives up after the attempt budget and keeps the original error', async () => {
    transaction.mockRejectedValue(writeConflict());

    const result = persist(buildRequest());
    const assertion = expect(result).rejects.toThrow(
      'TransactionWriteConflict',
    );
    await vi.runAllTimersAsync();

    await assertion;
    expect(transaction).toHaveBeenCalledTimes(5);
  });

  it('does not retry an unrelated failure', async () => {
    transaction.mockRejectedValue(new Error('disk full'));

    await expect(persist(buildRequest())).rejects.toThrow('disk full');
    expect(transaction).toHaveBeenCalledTimes(1);
  });
});
