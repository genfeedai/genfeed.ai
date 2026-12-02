import { isDeepStrictEqual } from 'node:util';
import { VisualProjectDispatchService } from '@api/collections/visual-projects/services/visual-project-dispatch.service';
import { VisualProjectsService } from '@api/collections/visual-projects/services/visual-projects.service';
import {
  parseCreate,
  visualInputHash,
} from '@api/collections/visual-projects/utils/visual-code-validation.util';
import { VisualCodeStatus } from '@genfeedai/contracts';
import { SystemWorkflowDispatchClass } from '@genfeedai/contracts/queue';
import { UnprocessableEntityException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';

function fixture() {
  const revision = {
    id: 'revision',
    projectId: 'project',
    number: 1,
    organizationId: 'org',
    brandId: 'brand',
    userId: 'user',
    status: VisualCodeStatus.QUEUED,
    cancelRequestedAt: null as Date | null,
    workflowExecutionId: 'execution',
    receipts: [] as unknown[],
    settings: { width: 640, height: 360, fps: 30, durationFrames: 30 },
    sourceCode: 'export const VisualComposition=()=>null;',
    sourceAssetIds: [],
    outputRequests: [{ format: 'mp4' }],
    props: {},
    modelKey: null,
  };
  const project = { id: 'project', brandId: 'brand', currentRevision: 1 };
  const transaction = {
    $queryRaw: vi.fn(),
    visualProject: {
      create: vi.fn(async () => project),
      findFirstOrThrow: vi.fn(async () => project),
      updateMany: vi.fn(),
    },
    visualRevision: { count: vi.fn(async () => 0), create: vi.fn() },
  };
  const prisma = {
    $transaction: vi.fn(async (callback) => callback(transaction)),
    visualProject: { findFirst: vi.fn() },
    visualRevision: {
      findFirst: vi.fn().mockResolvedValue(null),
      updateMany: vi.fn(async ({ where, data }) => {
        if (where.cancelRequestedAt === null && revision.cancelRequestedAt)
          return { count: 0 };
        if (where.status?.notIn?.includes(revision.status)) return { count: 0 };
        if (
          where.receipts &&
          !isDeepStrictEqual(where.receipts.equals, revision.receipts)
        )
          return { count: 0 };
        Object.assign(revision, data);
        return { count: 1 };
      }),
      findFirstOrThrow: vi.fn(async () => revision),
      findMany: vi.fn(async () => [revision]),
    },
    workflowExecution: {
      findFirst: vi.fn(async () => ({ id: 'execution' })),
      findFirstOrThrow: vi.fn(async () => ({
        result: { metadata: { dispatchClass: 'interactive' } },
      })),
    },
    workflowNodeClaim: {
      findFirst: vi.fn(
        async (): Promise<{ leaseOwnerId: string } | null> => null,
      ),
    },
  };
  const authorization = {
    project: vi.fn(async () => project),
    revision: vi.fn(async () => revision),
    authorizeBrand: vi.fn(),
  };
  const assets = { authorize: vi.fn() };
  const billing = {
    catalog: vi.fn(async () => ({ isAvailable: true, models: [] })),
    quote: vi.fn(async () => ({ maximumCredits: 0, modelKey: 'openai/test' })),
    quoteReceipt: vi.fn(() => ({ kind: 'quote' })),
    reconcileStopped: vi.fn(),
    recoverReservation: vi.fn(async (value) => value),
    reserve: vi.fn(async (): Promise<string | null> => 'hold'),
  };
  const queue = {
    withdrawUnstartedSystemWorkflowJob: vi.fn(async () => 'absent'),
  };
  const workflows = {
    registerAction: vi.fn(),
    enqueueWorkflow: vi.fn(async () => ({ executionId: 'execution' })),
  };
  const dispatcher = new VisualProjectDispatchService(
    prisma as never,
    authorization as never,
    billing as never,
    workflows as never,
    queue as never,
  );
  const service = new VisualProjectsService(
    prisma as never,
    authorization as never,
    assets as never,
    billing as never,
    workflows as never,
    dispatcher,
  );
  const user = {
    id: 'user',
    userId: 'user',
    organizationId: 'org',
    brandId: 'brand',
  };
  return {
    revision,
    prisma,
    billing,
    queue,
    service,
    dispatcher,
    user,
    workflows,
    authorization,
    assets,
    transaction,
  };
}
describe('visual cancellation queue ownership', () => {
  it('settles a definitely unstarted revision after withdrawing its deterministic job', async () => {
    const f = fixture();
    const cancelled = await f.service.cancel(f.user, 'project', {
      revision: 1,
    });
    expect(cancelled.revisions[0]).toMatchObject({
      diagnostics: ['visual_cancelled'],
      status: VisualCodeStatus.CANCELLED,
    });
    expect(f.queue.withdrawUnstartedSystemWorkflowJob).toHaveBeenCalledWith(
      'system-workflow-execution',
    );
    expect(f.revision.status).toBe(VisualCodeStatus.CANCELLED);
    expect(f.billing.reconcileStopped).toHaveBeenCalledOnce();
  });
  it('leaves a started queue owner responsible for confirmed pending provider costs', async () => {
    const f = fixture();
    f.queue.withdrawUnstartedSystemWorkflowJob.mockResolvedValue('started');
    const cancelled = await f.service.cancel(f.user, 'project', {
      revision: 1,
    });
    expect(cancelled.revisions[0].status).toBe(VisualCodeStatus.QUEUED);
    expect(f.revision.cancelRequestedAt).toBeInstanceOf(Date);
    expect(f.revision.status).toBe(VisualCodeStatus.QUEUED);
    expect(f.billing.reconcileStopped).not.toHaveBeenCalled();
  });
  it('does not settle while a durable engine lease remains live even after queue absence', async () => {
    const f = fixture();
    f.prisma.workflowNodeClaim.findFirst.mockResolvedValue({
      leaseOwnerId: 'owner',
    });
    const cancelled = await f.service.cancel(f.user, 'project', {
      revision: 1,
    });
    expect(cancelled.revisions[0].status).toBe(VisualCodeStatus.QUEUED);
    expect(f.billing.reconcileStopped).not.toHaveBeenCalled();
  });
  it('keeps bookkeeping retryable when queue ownership cannot be read', async () => {
    const f = fixture();
    f.queue.withdrawUnstartedSystemWorkflowJob.mockRejectedValue(
      new Error('redis unavailable'),
    );
    await expect(
      f.service.cancel(f.user, 'project', { revision: 1 }),
    ).rejects.toThrow('redis unavailable');
    expect(f.revision.status).toBe(VisualCodeStatus.QUEUED);
    expect(f.billing.reconcileStopped).not.toHaveBeenCalled();
  });
});

describe('visual action and HTTP service parity', () => {
  it.each([false, true])(
    'delegates the approved ceiling once and preserves proactive=%s dispatch',
    async (isProactive) => {
      const f = fixture();
      const create = vi
        .spyOn(f.service, 'create')
        .mockResolvedValue({ id: 'project', revisions: [] } as never);
      const input = {
        requestId: 'same-request',
        brandId: 'brand',
        maximumCredits: 10,
        sourceCode: 'exact source',
      };
      const result = await f.service.executeAgentAction(
        'generate_visual_code',
        input,
        {
          organizationId: 'org',
          userId: 'user',
          brandId: 'brand',
          isProactive,
        },
      );
      expect(create).toHaveBeenCalledWith(
        f.user,
        input,
        isProactive
          ? SystemWorkflowDispatchClass.BACKGROUND
          : SystemWorkflowDispatchClass.INTERACTIVE,
      );
      expect(result).toMatchObject({
        creditsUsed: 0,
        isBillingDelegated: true,
        success: true,
      });
    },
  );
  it.each([
    SystemWorkflowDispatchClass.INTERACTIVE,
    SystemWorkflowDispatchClass.BACKGROUND,
  ])(
    'inherits workflow dispatch class %s from the owned execution',
    async (dispatchClass) => {
      const f = fixture();
      f.prisma.workflowExecution.findFirstOrThrow.mockResolvedValue({
        result: { metadata: { dispatchClass } },
      });
      f.service.onModuleInit();
      const create = vi
        .spyOn(f.service, 'create')
        .mockResolvedValue({ id: 'project', revisions: [] } as never);
      const handler = f.workflows.registerAction.mock.calls.find(
        ([name]) => name === 'visual-code.generate',
      )?.[1];
      expect(handler).toBeDefined();
      await handler({
        input: { requestId: 'same-request', maximumCredits: 10 },
        context: { organizationId: 'org', userId: 'user', brandId: 'brand' },
        provenance: { executionId: 'parent-execution' },
      });
      expect(create).toHaveBeenCalledWith(
        f.user,
        { requestId: 'same-request', maximumCredits: 10 },
        dispatchClass,
      );
      expect(f.prisma.workflowExecution.findFirstOrThrow).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            id: 'parent-execution',
            organizationId: 'org',
            userId: 'user',
            isDeleted: false,
          },
        }),
      );
    },
  );
});

describe('durable visual dispatch admission', () => {
  const input = {
    requestId: 'request',
    brandId: 'brand',
    label: 'Visual',
    sourceCode: 'export const VisualComposition=()=>null;',
    settings: { width: 640, height: 360, fps: 30, durationFrames: 30 },
    maximumCredits: 10,
  };
  it('cancellation during reserve cannot enqueue late work or lose the admission record', async () => {
    const f = fixture();
    f.prisma.visualProject.findFirst.mockResolvedValue({
      id: 'project',
      inputHash: visualInputHash(parseCreate(input)),
    });
    let finish: (value: string) => void = () => {};
    f.billing.reserve.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const creating = f.service.create(f.user, input);
    const rejected = expect(creating).rejects.toThrow(
      'visual_admission_cancelled',
    );
    await vi.waitFor(() => expect(f.billing.reserve).toHaveBeenCalledOnce());
    expect(f.revision.receipts).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: 'admission', state: 'started' }),
      ]),
    );
    const cancelled = await f.service.cancel(f.user, 'project', {
      revision: 1,
    });
    expect(cancelled.revisions[0].cancelRequestedAt).toBeInstanceOf(Date);
    expect(f.billing.recoverReservation).toHaveBeenCalled();
    finish('hold');
    await rejected;
    expect(f.workflows.enqueueWorkflow).not.toHaveBeenCalled();
    expect(f.revision.status).toBe(VisualCodeStatus.CANCELLED);
  });
  it('rejects the seventeenth dispatch before wallet or queue access', async () => {
    const f = fixture();
    f.prisma.visualProject.findFirst.mockResolvedValue({
      id: 'project',
      inputHash: visualInputHash(parseCreate(input)),
    });
    f.revision.receipts = Array.from({ length: 16 }, (_, index) => ({
      id: `admission-${index}`,
      kind: 'admission',
      state: 'confirmed',
    }));
    await expect(f.service.create(f.user, input)).rejects.toThrow(
      'visual_admission_attempt_limit',
    );
    expect(f.billing.reserve).not.toHaveBeenCalled();
    expect(f.workflows.enqueueWorkflow).not.toHaveBeenCalled();
  });
});

describe('explicit visual action brand context', () => {
  it.each([undefined, '', '   '])(
    'rejects missing agent scope %s before project inference or wallet work',
    async (brandId) => {
      const f = fixture();
      await expect(
        f.service.executeAgentAction(
          'get_visual_code_project',
          { projectId: 'project' },
          { organizationId: 'org', userId: 'user', brandId },
        ),
      ).rejects.toThrow('brand_context_required');
      expect(f.authorization.project).not.toHaveBeenCalled();
      expect(
        f.prisma.workflowExecution.findFirstOrThrow,
      ).not.toHaveBeenCalled();
      expect(f.billing.reserve).not.toHaveBeenCalled();
      expect(f.billing.quote).not.toHaveBeenCalled();
      expect(f.workflows.enqueueWorkflow).not.toHaveBeenCalled();
    },
  );
  it.each([undefined, '', '   '])(
    'rejects missing workflow scope %s before querying its execution',
    async (brandId) => {
      const f = fixture();
      f.service.onModuleInit();
      const handler = f.workflows.registerAction.mock.calls.find(
        ([name]) => name === 'visual-code.status',
      )?.[1];
      expect(handler).toBeDefined();
      await expect(
        handler({
          input: { projectId: 'project' },
          context: { organizationId: 'org', userId: 'user', brandId },
          provenance: { executionId: 'execution' },
        }),
      ).rejects.toThrow('brand_context_required');
      expect(
        f.prisma.workflowExecution.findFirstOrThrow,
      ).not.toHaveBeenCalled();
      expect(f.authorization.project).not.toHaveBeenCalled();
      expect(f.billing.reserve).not.toHaveBeenCalled();
      expect(f.workflows.enqueueWorkflow).not.toHaveBeenCalled();
    },
  );
});

describe('permanent visual request identity conflicts', () => {
  const input = {
    requestId: 'deleted-request',
    brandId: 'brand',
    label: 'Visual',
    sourceCode: 'export const VisualComposition=()=>null;',
    settings: { width: 640, height: 360, fps: 30, durationFrames: 30 },
    maximumCredits: 10,
  };
  it('maps a removed project unique collision to 409 without returning deleted rows or dispatching', async () => {
    const f = fixture();
    // Active scoped reads cannot see the historical row, but its permanent unique key remains.
    f.prisma.visualProject.findFirst.mockResolvedValue(null);
    f.transaction.visualProject.create.mockRejectedValue({ code: 'P2002' });
    await expect(f.service.create(f.user, input)).rejects.toMatchObject({
      message: 'request_identity_conflict',
      status: 409,
    });
    expect(f.transaction.visualProject.create).toHaveBeenCalledOnce();
    for (const [query] of f.prisma.visualProject.findFirst.mock.calls) {
      expect(query.where).toMatchObject({
        organizationId: 'org',
        brandId: 'brand',
        isDeleted: false,
        requestId: 'deleted-request',
      });
    }
    expect(f.billing.reserve).not.toHaveBeenCalled();
    expect(f.workflows.enqueueWorkflow).not.toHaveBeenCalled();
  });
  it('maps a removed revision unique collision to 409 without wallet or queue dispatch', async () => {
    const f = fixture();
    f.transaction.visualRevision.create.mockRejectedValue({ code: 'P2002' });
    await expect(
      f.service.revise(f.user, 'project', {
        requestId: 'deleted-request',
        expectedRevision: 1,
        props: {},
        maximumCredits: 10,
      }),
    ).rejects.toMatchObject({
      message: 'request_identity_conflict',
      status: 409,
    });
    expect(f.transaction.visualRevision.create).toHaveBeenCalledOnce();
    for (const [query] of f.prisma.visualRevision.findFirst.mock.calls) {
      expect(query.where).toMatchObject({
        organizationId: 'org',
        brandId: 'brand',
        isDeleted: false,
        projectId: 'project',
      });
    }
    expect(f.billing.reserve).not.toHaveBeenCalled();
    expect(f.workflows.enqueueWorkflow).not.toHaveBeenCalled();
  });
  it('propagates non-unique persistence errors without a replay lookup', async () => {
    const f = fixture();
    const failure = new Error('database unavailable');
    f.transaction.visualProject.create.mockRejectedValue(failure);
    await expect(f.service.create(f.user, input)).rejects.toBe(failure);
    expect(f.prisma.visualProject.findFirst).toHaveBeenCalledOnce();
    expect(f.billing.reserve).not.toHaveBeenCalled();
    expect(f.workflows.enqueueWorkflow).not.toHaveBeenCalled();
  });
  it('propagates non-unique revision errors without treating a replay as success', async () => {
    const f = fixture();
    const failure = new Error('database unavailable');
    f.transaction.visualRevision.create.mockRejectedValue(failure);
    await expect(
      f.service.revise(f.user, 'project', {
        requestId: 'deleted-request',
        expectedRevision: 1,
        props: {},
        maximumCredits: 10,
      }),
    ).rejects.toBe(failure);
    expect(f.prisma.visualRevision.findFirst).toHaveBeenCalledTimes(2);
    expect(f.billing.reserve).not.toHaveBeenCalled();
    expect(f.workflows.enqueueWorkflow).not.toHaveBeenCalled();
  });
  it.each(['P2002', 'P2010'])(
    'preserves post-dispatch %s failures without replaying the revision transaction',
    async (code) => {
      const f = fixture();
      const error = Object.assign(new Error('dispatch outcome uncertain'), {
        code,
        meta: { driverAdapterError: { cause: { originalCode: '40001' } } },
      });
      f.transaction.visualRevision.create.mockResolvedValue(f.revision);
      const dispatch = vi
        .spyOn(f.dispatcher, 'dispatch')
        .mockRejectedValue(error);
      await expect(
        f.service.revise(f.user, 'project', {
          requestId: 'dispatch-request',
          expectedRevision: 1,
          props: {},
          maximumCredits: 10,
        }),
      ).rejects.toBe(error);
      expect(dispatch).toHaveBeenCalledOnce();
      expect(f.prisma.$transaction).toHaveBeenCalledOnce();
      expect(f.prisma.visualRevision.findFirst).toHaveBeenCalledTimes(2);
    },
  );
});

describe('malformed visual request bodies', () => {
  it.each([
    ['cancel', undefined],
    ['cancel', null],
    ['cancel', {}],
    ['cancel', { revision: 'one' }],
    ['cancel', { revision: 1, extra: true }],
    ['retry', undefined],
    ['retry', { requestId: 42 }],
    ['export', { requestId: 'request', revision: 'one' }],
    ['revise', { requestId: '' }],
  ] as const)(
    'rejects %s body %j as a client error before any write or dispatch',
    async (operation, body) => {
      const f = fixture();
      const failure = await f.service[operation](
        f.user as never,
        'project',
        body as never,
      ).catch((error: unknown) => error);
      expect(failure).toBeInstanceOf(UnprocessableEntityException);
      expect(f.prisma.visualRevision.updateMany).not.toHaveBeenCalled();
      expect(f.billing.reserve).not.toHaveBeenCalled();
      expect(f.workflows.enqueueWorkflow).not.toHaveBeenCalled();
    },
  );
});

describe('visual-code catalog brand scope', () => {
  const context = { organizationId: 'org', userId: 'user' };
  it.each([undefined, '', '   '])(
    'answers a missing brand %s with the way out and runs nothing',
    async (brandId) => {
      const f = fixture();
      const result = await f.service.executeAgentAction(
        'get_visual_code_catalog',
        { brandId },
        { ...context, brandId },
      );
      expect(result).toEqual({
        creditsUsed: 0,
        data: {
          code: 'brand_context_required',
          recoveryAction: 'select_brand',
        },
        error: expect.stringContaining('Pass brandId from get_brands'),
        success: false,
      });
      expect(f.authorization.authorizeBrand).not.toHaveBeenCalled();
      expect(f.billing.catalog).not.toHaveBeenCalled();
    },
  );
  it('reads the catalog for the brand named in the call when the connection has no active brand', async () => {
    const f = fixture();
    const result = await f.service.executeAgentAction(
      'get_visual_code_catalog',
      { brandId: 'brand-b' },
      context,
    );
    expect(result).toMatchObject({
      data: { isAvailable: true, models: [] },
      success: true,
    });
    expect(f.authorization.authorizeBrand).toHaveBeenCalledWith(
      expect.objectContaining({ brandId: 'brand-b', organizationId: 'org' }),
      'brand-b',
    );
  });
  it('quotes a create request for the brand named inside it when the connection has no active brand', async () => {
    const f = fixture();
    const result = await f.service.executeAgentAction(
      'quote_visual_code_generation',
      {
        operation: 'create',
        input: {
          brandId: 'brand-b',
          label: 'Visual',
          requestId: 'request',
          settings: { width: 640, height: 360, fps: 30, durationFrames: 30 },
          sourceCode: 'export const VisualComposition=()=>null;',
        },
      },
      context,
    );
    expect(result).toMatchObject({ success: true });
    expect(f.authorization.authorizeBrand).toHaveBeenCalledWith(
      expect.objectContaining({ brandId: 'brand-b', organizationId: 'org' }),
      'brand-b',
    );
  });
  it('answers a quote that names no brand anywhere with where it goes', async () => {
    const f = fixture();
    const result = await f.service.executeAgentAction(
      'quote_visual_code_generation',
      { operation: 'create', input: { label: 'No brand' } },
      context,
    );
    expect(result).toMatchObject({
      data: { code: 'brand_context_required' },
      error: expect.stringContaining('input.input'),
      success: false,
    });
    expect(f.billing.quote).not.toHaveBeenCalled();
  });
  it('still refuses a project operation without a brand', async () => {
    const f = fixture();
    await expect(
      f.service.executeAgentAction(
        'get_visual_code_project',
        { projectId: 'project' },
        context,
      ),
    ).rejects.toThrow('brand_context_required');
  });
  it('answers the workflow alias with the same result, and keeps the strict contract action throwing', async () => {
    const f = fixture();
    f.service.onModuleInit();
    const handlerFor = (id: string) =>
      f.workflows.registerAction.mock.calls.find(([name]) => name === id)?.[1];
    const args = {
      input: {},
      context,
      provenance: { executionId: 'execution' },
    };
    await expect(
      handlerFor('get_visual_code_catalog')(args),
    ).resolves.toMatchObject({
      data: { code: 'brand_context_required' },
      success: false,
    });
    await expect(handlerFor('visual-code.catalog')(args)).rejects.toThrow(
      'brand_context_required',
    );
  });
});
