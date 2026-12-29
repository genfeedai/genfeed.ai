import { createHash } from 'node:crypto';
import { billableProfile } from '@api/helpers/utils/credits/model-billable-quote.fixture';
import { modelBillableQuoteSnapshotSchema } from '@api/helpers/utils/credits/model-billable-quote.schema';
import type { ByokService } from '@api/services/byok/byok.service';
import type { CrunClient } from '@api/services/integrations/crun/crun-client.service';
import {
  CRUN_POLL_DELAY_CURVE_MS,
  CRUN_POLL_MAX_ATTEMPTS,
  CrunTaskService,
  getCrunNextPollDelayMs,
} from '@api/services/integrations/crun/crun-task.service';
import { IngredientCategory, ModelCategory } from '@genfeedai/contracts';
import { computeTotalPollWindowMs } from '@genfeedai/contracts/queue';
import { quoteModelBillablePricing } from '@genfeedai/pricing';
import type { CrunGenerationTask } from '@genfeedai/prisma';
import { asConfigService } from '@libs/config/config.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';

function task(overrides: Partial<CrunGenerationTask> = {}): CrunGenerationTask {
  const result = quoteModelBillablePricing(
    billableProfile({
      key: 'crun/google/nano-banana-pro',
      provider: 'crun',
      isFree: true,
      cost: 0,
    }),
    {
      modelKey: 'crun/google/nano-banana-pro',
      provider: 'crun',
      outputs: 1,
      requests: 1,
    },
    1,
    new Date().toISOString(),
  );
  if (result.status !== 'priced') throw new Error('Fixture quote invalid');
  const fingerprint = createHash('sha256')
    .update('fixture-hosted-key')
    .digest('hex');
  return {
    reservationId: null,
    fundingBinding: { kind: 'free' },
    userId: 'user-1',
    modelKey: 'crun/google/nano-banana-pro',
    endpoint: 'google/nano-banana-pro',
    contractVersion: 'version-1',
    inputHash: 'a'.repeat(64),
    quoteSnapshot: {
      ...result.snapshot,
      providerQuote: {
        provider: 'crun',
        estimated: false,
        providerCreditsPerTask: '8',
        quoteHash: 'b'.repeat(64),
        inputHash: 'a'.repeat(64),
        contractVersion: 'version-1',
        creditsPerUsd: '1000',
        acquisitionRateVersion: 'fixture-rate',
        credentialSource: 'hosted',
        credentialId: null,
        credentialFingerprint: fingerprint,
      },
    },
    id: 'task-1',
    organizationId: 'org-1',
    ingredientId: 'image-1',
    credentialSource: 'hosted',
    credentialId: null,
    credentialFingerprint: createHash('sha256')
      .update('fixture-hosted-key')
      .digest('hex'),
    providerTaskId: 'known',
    state: 'pending',
    version: 0,
    isDeleted: false,
    ...overrides,
  } as CrunGenerationTask;
}

describe('Crun durable credential and lease boundaries', () => {
  const lookup = vi.fn();
  const retained = vi.fn();
  const updateMany = vi.fn();
  const findFirst = vi.fn();
  const findMany = vi.fn();
  const transaction = {
    crunGenerationTask: { updateMany, findFirst, findMany },
    ingredient: {
      findFirst: vi.fn().mockResolvedValue({
        category: IngredientCategory.IMAGE,
        generationBilling: null,
      }),
    },
  };
  const startTransaction = vi.fn();
  const get = vi.fn();
  const createTask = vi.fn();
  const taskInfo = vi.fn();
  const modelFind = vi.fn();
  let service: CrunTaskService;

  beforeEach(() => {
    vi.clearAllMocks();
    transaction.ingredient.findFirst.mockResolvedValue({
      category: IngredientCategory.IMAGE,
      generationBilling: null,
    });
    startTransaction.mockImplementation(
      async (callback: (tx: typeof transaction) => unknown) =>
        callback(transaction),
    );
    lookup.mockResolvedValue(undefined);
    retained.mockResolvedValue(undefined);
    findFirst.mockResolvedValue(task());
    get.mockImplementation((key: string) =>
      key === 'CRUN_API_KEY' ? 'fixture-hosted-key' : 'false',
    );
    service = new CrunTaskService(
      asPrismaService({
        ...transaction,
        model: { findFirst: modelFind },
        $transaction: startTransaction,
      }),
      {
        lookupApiKey: lookup,
        lookupRetainedCrunApiKey: retained,
      } as unknown as ByokService,
      asConfigService({ get }),
      { createTask, taskInfo } as unknown as CrunClient,
    );
  });

  it('drains accepted hosted tasks on the hosted key', async () => {
    expect(await service.resolveOriginalCredential(task())).toMatchObject({
      credentialSource: 'hosted',
      credentialId: null,
    });
    expect(lookup).not.toHaveBeenCalled();
  });

  it('drains retained disabled/re-encrypted BYOK plaintext while new submission stays blocked', async () => {
    const frozen = task({
      credentialSource: 'byok',
      credentialId: null,
      credentialFingerprint: createHash('sha256')
        .update('fixture-byok-key')
        .digest('hex'),
    });
    findFirst.mockResolvedValue(frozen);
    retained.mockResolvedValue({ apiKey: 'fixture-byok-key' });
    expect(await service.resolveOriginalCredential(frozen)).toMatchObject({
      credentialSource: 'byok',
      credentialId: null,
    });
    expect(await service.resolveSubmissionCredential(frozen)).toBeNull();
    expect(lookup).toHaveBeenCalledWith('org-1', 'crun');
    expect(get).not.toHaveBeenCalled();
  });
  it.each(['deleted', 'rotated', 'unreadable'])(
    'recovers %s retained key without hosted fallback',
    async (cause) => {
      const frozen = task({
        credentialSource: 'byok',
        credentialId: null,
        credentialFingerprint: createHash('sha256')
          .update('fixture-byok-key')
          .digest('hex'),
      });
      findFirst.mockResolvedValue(frozen);
      if (cause === 'unreadable')
        retained.mockRejectedValue(new Error('fixture decrypt failure'));
      else
        retained.mockResolvedValue(
          cause === 'rotated' ? { apiKey: 'rotated-key' } : undefined,
        );
      expect(await service.resolveOriginalCredential(frozen)).toBeNull();
      expect(get).not.toHaveBeenCalled();
    },
  );
  it.each(['prepared', 'submitting', 'finalized'])(
    'denies retained bypass in %s state',
    async (state) => {
      const frozen = task({ state });
      findFirst.mockResolvedValue(frozen);
      expect(await service.resolveOriginalCredential(frozen)).toBeNull();
      expect(retained).not.toHaveBeenCalled();
    },
  );
  it('denies wrong durable identity, missing task ID, and rotated hosted key', async () => {
    findFirst.mockResolvedValue(null);
    expect(await service.resolveOriginalCredential(task())).toBeNull();
    findFirst.mockResolvedValue(task({ credentialFingerprint: 'foreign' }));
    expect(await service.resolveOriginalCredential(task())).toBeNull();
    findFirst.mockResolvedValue(task({ providerTaskId: null }));
    expect(await service.resolveOriginalCredential(task())).toBeNull();
    findFirst.mockResolvedValue(task());
    get.mockReturnValue('rotated-key');
    expect(await service.resolveOriginalCredential(task())).toBeNull();
  });
  it('re-enters the task tenant for receipt lookups', async () => {
    await service.findForIngredient('org-1', 'image-1');
    expect(findFirst).toHaveBeenCalledWith({
      where: {
        organizationId: 'org-1',
        ingredientId: 'image-1',
        isDeleted: false,
      },
    });
  });

  it('claims bounded due rows transactionally through 60-second versioned leases', async () => {
    const now = new Date('2026-10-01T00:00:00Z');
    findMany.mockResolvedValue([
      task(),
      task({ id: 'task-2', organizationId: 'org-2' }),
    ]);
    updateMany
      .mockResolvedValueOnce({ count: 1 })
      .mockResolvedValueOnce({ count: 0 });
    const claimed = await service.claimDue(now);
    expect(claimed).toHaveLength(1);
    expect(claimed[0]).toMatchObject({
      version: 1,
      leaseUntil: new Date(now.getTime() + 60000),
    });
    expect(findMany.mock.calls[0][0]).toMatchObject({
      take: 100,
      where: { isDeleted: false, nextPollAt: { lte: now } },
    });
    expect(updateMany.mock.calls[0][0].where).toMatchObject({
      id: 'task-1',
      organizationId: 'org-1',
      isDeleted: false,
      version: 0,
    });
    expect(updateMany.mock.calls[1][0].where.organizationId).toBe('org-2');
  });

  describe('claim whose transaction does not start (#14197)', () => {
    const databaseError = (message: string) =>
      Object.assign(new Error(message), { code: 'P2028' });

    beforeEach(() => {
      vi.useFakeTimers();
    });
    afterEach(() => {
      vi.useRealTimers();
    });

    it('still claims the due task once the pool has a connection', async () => {
      findMany.mockResolvedValue([task()]);
      updateMany.mockResolvedValue({ count: 1 });
      startTransaction.mockRejectedValueOnce(
        databaseError('Unable to start a transaction in the given time.'),
      );

      const claim = service.claimDue();
      claim.catch(() => undefined);
      await vi.runAllTimersAsync();

      await expect(claim).resolves.toMatchObject([
        { id: 'task-1', version: 1 },
      ]);
    });

    it('does not repeat a claim that expired after it started', async () => {
      findMany.mockResolvedValue([task()]);
      updateMany.mockResolvedValue({ count: 1 });
      startTransaction.mockRejectedValueOnce(
        databaseError('Transaction already closed: expired transaction.'),
      );

      const claim = service.claimDue();
      claim.catch(() => undefined);
      await vi.runAllTimersAsync();

      await expect(claim).rejects.toThrow('Transaction already closed');
    });
  });

  it('records cancellation intent without pretending to cancel or releasing funding', async () => {
    const now = new Date();
    await service.requestCancellation('org-1', 'image-1', now);
    expect(updateMany).toHaveBeenCalledWith({
      data: { cancelRequestedAt: now },
      where: {
        organizationId: 'org-1',
        ingredientId: 'image-1',
        isDeleted: false,
        state: { not: 'finalized' },
      },
    });
  });
  it('atomic prepared claim precedes the one request and acceptance persistence', async () => {
    get.mockImplementation((key: string) =>
      key === 'CRUN_API_KEY' ? 'fixture-hosted-key' : 'false',
    );
    modelFind.mockResolvedValue({ id: 'model-1' });
    updateMany.mockResolvedValue({ count: 1 });
    createTask.mockImplementation(async () => {
      expect(updateMany.mock.calls[0][0].data.state).toBe('submitting');
      return { isValid: true, data: { taskId: 'opaque-ID' } };
    });
    const prepared = task({
      state: 'prepared',
      endpoint: 'google/nano-banana-pro',
    });
    findFirst.mockResolvedValue(prepared);
    expect(
      await service.submit(prepared, {
        model: prepared.endpoint,
        input: { prompt: 'fixture' },
      }),
    ).toEqual({ isSubmitted: true, taskId: 'opaque-ID' });
    expect(updateMany.mock.calls[1][0].data).toMatchObject({
      providerTaskId: 'opaque-ID',
      state: 'pending',
    });
    updateMany.mockResolvedValueOnce({ count: 0 });
    await service.submit(prepared, {
      model: prepared.endpoint,
      input: { prompt: 'fixture' },
    });
    expect(createTask).toHaveBeenCalledTimes(1);
  });
  it.each(['kling/v2-5-turbo-pro', 'google/veo3-1-fast-t2v'])(
    'submits only category-bound video funding for %s',
    async (endpoint) => {
      get.mockImplementation((key: string) =>
        key === 'CRUN_API_KEY' ? 'fixture-hosted-key' : 'false',
      );
      modelFind.mockResolvedValue({ id: 'model-1' });
      updateMany.mockResolvedValue({ count: 1 });
      createTask.mockResolvedValue({
        isValid: true,
        data: { taskId: 'opaque-video' },
      });
      const prepared = task({
        state: 'prepared',
        endpoint,
        modelKey: `crun/${endpoint}`,
      });
      const quote = modelBillableQuoteSnapshotSchema.parse(
        prepared.quoteSnapshot,
      );
      quote.modelKey = prepared.modelKey;
      quote.pricingProfile.key = prepared.modelKey;
      prepared.quoteSnapshot = quote as never;
      findFirst.mockResolvedValue(prepared);
      transaction.ingredient.findFirst.mockResolvedValue({
        category: IngredientCategory.VIDEO,
        generationBilling: null,
      });
      expect(
        await service.submit(prepared, {
          model: endpoint,
          input: { prompt: 'fixture' },
        }),
      ).toMatchObject({ isSubmitted: true });
      expect(modelFind).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ category: ModelCategory.VIDEO }),
        }),
      );
      expect(createTask).toHaveBeenCalledOnce();
    },
  );
  it.each(['image-route-video', 'video-route-image', 'unknown-route'])(
    'denies %s task binding before provider create',
    async (mode) => {
      get.mockImplementation((key: string) =>
        key === 'CRUN_API_KEY' ? 'fixture-hosted-key' : 'false',
      );
      modelFind.mockResolvedValue({ id: 'model-1' });
      const prepared = task({ state: 'prepared' });
      if (mode !== 'image-route-video') {
        prepared.endpoint =
          mode === 'unknown-route' ? 'unknown/model' : 'kling/v2-5-turbo-pro';
        prepared.modelKey = `crun/${prepared.endpoint}`;
        const quote = modelBillableQuoteSnapshotSchema.parse(
          prepared.quoteSnapshot,
        );
        quote.modelKey = prepared.modelKey;
        quote.pricingProfile.key = prepared.modelKey;
        prepared.quoteSnapshot = quote as never;
      }
      transaction.ingredient.findFirst.mockResolvedValue({
        category:
          mode === 'image-route-video'
            ? IngredientCategory.VIDEO
            : IngredientCategory.IMAGE,
        generationBilling: null,
      });
      findFirst.mockResolvedValue(prepared);
      await expect(
        service.submit(prepared, {
          model: prepared.endpoint,
          input: { prompt: 'fixture' },
        }),
      ).rejects.toMatchObject({
        response: { code: 'CRUN_TASK_BINDING_INVALID' },
      });
      expect(createTask).not.toHaveBeenCalled();
    },
  );
  it('recovers submitting-without-ID after restart without CreateTask', async () => {
    updateMany.mockResolvedValue({ count: 1 });
    findFirst.mockResolvedValue(
      task({ state: 'submitting', providerTaskId: null }),
    );
    await service.poll(task({ state: 'submitting', providerTaskId: null }));
    expect(updateMany.mock.calls[0][0].data).toMatchObject({
      state: 'recovery-required',
      recoveryCode: 'CRUN_ACCEPTANCE_AMBIGUOUS',
    });
    expect(createTask).not.toHaveBeenCalled();
    expect(taskInfo).not.toHaveBeenCalled();
  });
  it('keeps sanitized receipt durable while media URLs remain ephemeral', async () => {
    updateMany.mockResolvedValue({ count: 1 });
    const info = {
      taskId: 'known',
      provider: 'google',
      modelVersion: 'upstream-v1',
      status: 'success',
      credits: '8',
      createdAtSeconds: 1,
      mediaCount: 1,
      mediaUrls: ['https://fixture.test/image?private=secret'],
      recoveryCode: null,
    };
    taskInfo.mockResolvedValue({ isValid: true, data: info });
    findFirst.mockResolvedValue(task({ providerTaskId: 'known' }));
    expect(
      await service.poll(
        task({
          providerTaskId: 'known',
          deadlineAt: new Date(Date.now() + 60000),
          pollCount: 0,
        }),
      ),
    ).toMatchObject({ info, task: { providerTaskId: 'known' } });
    const persisted = updateMany.mock.calls[0][0].data.terminalReceipt;
    expect(persisted).toMatchObject({ credits: '8', mediaCount: 1 });
    expect(JSON.stringify(persisted)).not.toContain('private');
    expect(persisted).not.toHaveProperty('mediaUrls');
  });
  it('bounds consecutive known-task 404s without changing provider identity', async () => {
    findFirst.mockResolvedValue(task({ providerTaskId: 'known' }));
    updateMany.mockResolvedValue({ count: 1 });
    taskInfo.mockResolvedValue({
      isValid: false,
      reasonCode: 'CRUN_TASK_NOT_FOUND',
      disposition: 'deferred',
      retryAfterMs: 30000,
    });
    await service.poll(
      task({
        providerTaskId: 'known',
        deadlineAt: new Date(Date.now() + 60000),
        pollCount: 2,
        failureCode: 'CRUN_TASK_NOT_FOUND_2',
      }),
    );
    expect(updateMany.mock.calls[0][0].data).toMatchObject({
      state: 'recovery-required',
      recoveryCode: 'CRUN_TASK_NOT_FOUND',
    });
    expect(createTask).not.toHaveBeenCalled();
  });
  it('caps a long status Retry-After at the frozen polling deadline', async () => {
    const now = new Date();
    const deadlineAt = new Date(now.getTime() + 45000);
    const claimed = task({ providerTaskId: 'known', deadlineAt, pollCount: 0 });
    findFirst.mockResolvedValue(claimed);
    updateMany.mockResolvedValue({ count: 1 });
    taskInfo.mockResolvedValue({
      isValid: false,
      disposition: 'deferred',
      reasonCode: 'CRUN_RATE_LIMITED',
      retryAfterMs: 3600000,
    });
    await service.poll(claimed, now);
    expect(updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          nextPollAt: deadlineAt,
          leaseUntil: null,
        }),
      }),
    );
    expect(createTask).not.toHaveBeenCalled();
  });

  it('schedules fast initial polling on submit and steps up progressively while preserving the 20-minute window', async () => {
    const now = new Date('2026-10-04T12:00:00Z');
    modelFind.mockResolvedValue({ id: 'model-1' });
    updateMany.mockResolvedValue({ count: 1 });
    createTask.mockResolvedValue({
      isValid: true,
      data: { taskId: 'fast-id' },
    });
    const prepared = task({
      state: 'prepared',
      endpoint: 'google/nano-banana-pro',
    });
    findFirst.mockResolvedValue(prepared);

    await service.submit(
      prepared,
      { model: prepared.endpoint, input: { prompt: 'fixture' } },
      now,
    );

    expect(updateMany.mock.calls[0][0].data.nextPollAt).toEqual(
      new Date(now.getTime() + 3_000),
    );

    const deadlineAt = new Date(now.getTime() + 1_200_000);
    const expectedDelays = [5_000, 10_000, 15_000, 30_000, 30_000];
    for (const [pollCount, expectedDelay] of expectedDelays.entries()) {
      updateMany.mockClear();
      const running = task({
        providerTaskId: 'fast-id',
        deadlineAt,
        pollCount,
      });
      findFirst.mockResolvedValue(running);
      taskInfo.mockResolvedValue({
        isValid: true,
        data: {
          taskId: 'fast-id',
          provider: 'google',
          modelVersion: 'upstream-v1',
          status: 'running',
          credits: null,
          createdAtSeconds: 1,
          mediaCount: 0,
          mediaUrls: [],
          recoveryCode: null,
        },
      });
      await service.poll(running, now);
      expect(updateMany.mock.calls[0][0].data.nextPollAt).toEqual(
        new Date(now.getTime() + expectedDelay),
      );
    }

    expect(getCrunNextPollDelayMs(0)).toBe(3_000);
    expect(
      computeTotalPollWindowMs(
        CRUN_POLL_MAX_ATTEMPTS,
        CRUN_POLL_DELAY_CURVE_MS,
      ),
    ).toBeGreaterThanOrEqual(1_200_000);
  });
});

describe('Crun abandoned prepared tasks', () => {
  const updateMany = vi.fn().mockResolvedValue({ count: 1 });
  const findMany = vi.fn();
  const service = new CrunTaskService(
    asPrismaService({
      crunGenerationTask: { updateMany, findMany },
    }),
    {} as unknown as ByokService,
    asConfigService({ get: vi.fn() }),
    {} as unknown as CrunClient,
  );
  const now = new Date('2026-10-04T12:00:00Z');

  beforeEach(() => vi.clearAllMocks());

  it('fails a prepared row tenant-scoped with the unsubmitted receipt', async () => {
    await service.failPrepared(
      task({ state: 'prepared', providerTaskId: null, version: 2 }),
      'CRUN_DISPATCH_ABORTED',
      now,
    );
    expect(updateMany).toHaveBeenCalledWith({
      where: expect.objectContaining({
        id: 'task-1',
        organizationId: 'org-1',
        isDeleted: false,
        state: 'prepared',
        version: 2,
        providerTaskId: null,
      }),
      data: expect.objectContaining({
        state: 'provider-failed',
        failureCode: 'CRUN_DISPATCH_ABORTED',
        terminalReceipt: { isAccepted: false, credits: '0' },
        nextPollAt: now,
      }),
    });
  });

  it('never moves a row the poller already owns', async () => {
    await service.failPrepared(task({ state: 'pending' }), 'X', now);
    expect(updateMany).not.toHaveBeenCalled();
  });

  it('sweeps only prepared rows older than the threshold', async () => {
    findMany.mockResolvedValue([
      task({ state: 'prepared', providerTaskId: null }),
    ]);
    expect(await service.failStalePrepared(now, 60_000)).toBe(1);
    expect(findMany.mock.calls[0][0].where).toMatchObject({
      isDeleted: false,
      state: 'prepared',
      providerTaskId: null,
      createdAt: { lte: new Date(now.getTime() - 60_000) },
    });
    expect(updateMany).toHaveBeenCalledTimes(1);
    expect(updateMany.mock.calls[0][0].data).toMatchObject({
      failureCode: 'CRUN_PREPARED_ABANDONED',
    });
  });
});
