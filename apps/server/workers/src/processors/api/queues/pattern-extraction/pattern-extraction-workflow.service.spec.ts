import type { SystemWorkflowActionRequest } from '@api/collections/workflows/system-workflow-runner.service';
import { PatternExtractionWorkflowService } from '@workers/processors/api/queues/pattern-extraction/pattern-extraction-workflow.service';
import { PATTERN_EXTRACTION_ACTION_IDS } from '@workers/processors/api/queues/pattern-extraction/pattern-extraction-workflow-definition';
import { pagedDelegate } from '@workers/testing/paged-delegate';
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
  const warn = vi.fn();
  const upsertPattern = vi.fn();
  let transaction: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.useFakeTimers();
    transaction = vi.fn();
    warn.mockClear();
    upsertPattern.mockReset();
    const handlers = new Map<string, unknown>();
    const workflowRunner = {
      registerAction: (id: string, handler: unknown) =>
        handlers.set(id, handler),
      registerWorkflow: vi.fn(),
    };
    const service = new PatternExtractionWorkflowService(
      { $transaction: transaction } as never,
      { upsertPattern } as never,
      workflowRunner as never,
      {} as never,
      { warn } as never,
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

  it('saves the candidate when a burst of conflicts lasts several seconds', async () => {
    const burstEndsAt = Date.now() + 3_000;
    transaction.mockImplementation(async () => {
      if (Date.now() < burstEndsAt) throw writeConflict();
      return { promotedPublic: false };
    });
    const random = vi.spyOn(Math, 'random').mockReturnValue(0.5);

    try {
      const outcome = persist(buildRequest()).catch((error: unknown) => error);
      await vi.runAllTimersAsync();
      expect(await outcome).toEqual({ promotedPublic: false });
    } finally {
      random.mockRestore();
    }
  });

  it('gives up after the attempt budget and keeps the original error', async () => {
    transaction.mockRejectedValue(writeConflict());

    const result = persist(buildRequest());
    const assertion = expect(result).rejects.toThrow(
      'TransactionWriteConflict',
    );
    await vi.runAllTimersAsync();

    await assertion;
    expect(transaction).toHaveBeenCalledTimes(10);
  });

  it.each([
    [writeConflict(), 'serialization', 10],
    [
      Object.assign(new Error('private data'), { code: 'P2034' }),
      'serialization',
      10,
    ],
    [Object.assign(new Error('unique'), { code: 'P2002' }), 'unique', 10],
    [
      Object.assign(
        new Error('Unable to start a transaction in the given time.'),
        { code: 'P2028' },
      ),
      'start_timeout',
      5,
    ],
    [new Error('private data'), 'other', 1],
  ] as const)(
    'reports a sanitized terminal outcome for %s',
    async (error, category, attempts) => {
      transaction.mockRejectedValue(error);
      const assertion = expect(persist(buildRequest())).rejects.toBe(error);
      await vi.runAllTimersAsync();
      await assertion;
      expect(warn.mock.calls.at(-1)).toEqual([
        'PatternExtractionWorkflowService candidate persistence failed',
        { attempts, category, outcome: 'failed' },
      ]);
      expect(JSON.stringify(warn.mock.calls)).not.toContain('private data');
    },
  );

  it('counts start waits separately from the conflict budget', async () => {
    const conflict = writeConflict();
    transaction
      .mockRejectedValueOnce(
        Object.assign(
          new Error('Unable to start a transaction in the given time.'),
          { code: 'P2028' },
        ),
      )
      .mockRejectedValue(conflict);

    const assertion = expect(persist(buildRequest())).rejects.toBe(conflict);
    await vi.runAllTimersAsync();
    await assertion;
    expect(warn.mock.calls.at(-1)?.[1]).toEqual({
      attempts: 11,
      category: 'serialization',
      outcome: 'failed',
    });
  });

  it('commits only one candidate when a transaction aborts after the pattern write', async () => {
    const committed: unknown[] = [];
    let abort = true;
    transaction.mockImplementation(async (run) => {
      const pending: unknown[] = [];
      const tx = {
        patternExtractionCheckpoint: {
          findUnique: async () => null,
          upsert: async () => undefined,
        },
        pending,
      };
      const result = await run(tx);
      if (abort) {
        abort = false;
        throw writeConflict();
      }
      committed.push(...pending);
      return result;
    });
    upsertPattern.mockImplementation((pattern, tx) => tx.pending.push(pattern));
    const result = persist(buildRequest());
    await vi.runAllTimersAsync();
    await expect(result).resolves.toEqual({ promotedPublic: false });
    expect(committed).toEqual([{ key: 'value' }]);
  });

  it('does not retry an unrelated failure', async () => {
    transaction.mockRejectedValue(new Error('disk full'));

    await expect(persist(buildRequest())).rejects.toThrow('disk full');
    expect(transaction).toHaveBeenCalledTimes(1);
  });
});

describe('PatternExtractionWorkflowService eligible organizations', () => {
  it('lists every organization with performance rows a page at a time', async () => {
    const organizations = (from: number, to: number) =>
      Array.from({ length: (to - from) * 2 }, (_, index) => ({
        organizationId: `org-${String(from + Math.floor(index / 2)).padStart(3, '0')}`,
      }));
    const adPerformance = pagedDelegate(
      organizations(0, 230),
      'organizationId',
    );
    const contentPerformance = pagedDelegate(
      organizations(200, 250),
      'organizationId',
    );
    const service = new PatternExtractionWorkflowService(
      { adPerformance, contentPerformance } as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );

    const ids = await service.listEligibleOrganizationIds();

    expect(ids).toEqual(
      organizations(0, 250)
        .filter((_, index) => index % 2 === 0)
        .map(({ organizationId }) => organizationId),
    );
    expect(
      Math.max(...adPerformance.pageSizes, ...contentPerformance.pageSizes),
    ).toBeLessThanOrEqual(100);
  });
});
