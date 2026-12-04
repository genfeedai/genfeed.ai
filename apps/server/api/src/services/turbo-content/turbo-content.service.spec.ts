import type { BrandsService } from '@api/collections/brands/services/brands.service';
import type { WorkflowExecutionQueueService } from '@api/collections/workflows/services/workflow-execution-queue.service';
import type { SystemWorkflowRunnerService } from '@api/collections/workflows/system-workflow-runner.service';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import type { HarnessGenerationService } from '@api/services/harness/harness-generation.service';
import type { TurboContentRequest } from '@api/services/turbo-content/interfaces/turbo-content.interfaces';
import { TurboContentService } from '@api/services/turbo-content/turbo-content.service';
import { TURBO_CONTENT_ACTION_IDS } from '@api/services/turbo-content/turbo-content-workflow-definition';
import { delegateFindOneSelect } from '@api-test/mocks/service.mocks';
import { SystemWorkflowDispatchClass } from '@genfeedai/contracts/queue';
import type { LoggerService } from '@libs/logger/logger.service';

describe('TurboContentService', () => {
  const request: TurboContentRequest = {
    brandId: 'brand-1',
    count: 2,
    organizationId: 'org-1',
    params: { topic: 'launch' },
    skillSlug: 'content-writing',
  };
  const brands = {
    findOne: vi.fn(),
    findOneSelect: delegateFindOneSelect(),
  };
  const workflowQueue = {
    queueSystemWorkflow: vi.fn(),
  };
  const workflowRunner = {
    registerAction: vi.fn(),
    registerWorkflow: vi.fn(),
    runWithRegisteredWorkflowModule: vi.fn(
      async <T>(
        _input: { canonicalId: string; organizationId: string },
        work: () => Promise<T>,
      ) => work(),
    ),
  };
  const harness = {
    formatBrief: vi.fn(),
    resolveTextBrief: vi.fn(),
  };
  const service = new TurboContentService(
    brands as unknown as BrandsService,
    workflowRunner as unknown as SystemWorkflowRunnerService,
    workflowQueue as unknown as WorkflowExecutionQueueService,
    { log: vi.fn(), warn: vi.fn() } as unknown as LoggerService,
    harness as unknown as HarnessGenerationService,
  );

  beforeEach(() => {
    vi.clearAllMocks();
    brands.findOne.mockResolvedValue({
      id: request.brandId,
      organizationId: request.organizationId,
    });
    workflowQueue.queueSystemWorkflow.mockResolvedValue('workflow-job-1');
  });

  it('queues the immutable workflow through the shared workflow queue', async () => {
    await expect(service.queueTurboRun(request, 'user-1')).resolves.toEqual({
      jobId: 'workflow-job-1',
      status: 'queued',
    });

    expect(workflowQueue.queueSystemWorkflow).toHaveBeenCalledWith(
      expect.objectContaining({
        canonicalId: 'content.turbo.generate.content-writing',
        inputValues: { request },
        organizationId: request.organizationId,
        userId: 'user-1',
      }),
      expect.stringMatching(/^turbo-content-/),
      { attempts: 1, dispatchClass: SystemWorkflowDispatchClass.INTERACTIVE },
    );
  });

  it('rejects a missing tenant-owned brand before queueing', async () => {
    brands.findOne.mockResolvedValue(null);

    await expect(service.queueTurboRun(request)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(workflowQueue.queueSystemWorkflow).not.toHaveBeenCalled();
  });

  it('denies a direct run request before a queue write', async () => {
    workflowRunner.runWithRegisteredWorkflowModule.mockRejectedValueOnce(
      new Error('Turbo run disabled'),
    );
    await expect(service.queueTurboRun(request, 'user-1')).rejects.toThrow(
      'Turbo run disabled',
    );
    expect(workflowRunner.runWithRegisteredWorkflowModule).toHaveBeenCalledWith(
      {
        canonicalId: 'content.turbo.generate.content-writing',
        organizationId: 'org-1',
      },
      expect.any(Function),
    );
    expect(workflowQueue.queueSystemWorkflow).not.toHaveBeenCalled();
  });

  describe('prepare-item action', () => {
    const itemInput = { ...request, itemIndex: 0 };

    async function prepareItem() {
      service.onModuleInit();
      const call = workflowRunner.registerAction.mock.calls.find(
        ([id]) => id === TURBO_CONTENT_ACTION_IDS.PREPARE_ITEM,
      );
      const action = call?.[1] as (input: unknown) => Promise<{
        context: { brandVoice: string; platforms: string[] };
      }>;
      return action({
        context: { organizationId: 'org-1', userId: 'user-1' },
        input: { item: itemInput },
      });
    }

    it('passes the brand harness brief, with past feedback, as the brand voice', async () => {
      harness.resolveTextBrief.mockResolvedValue({ appliedPacks: [] });
      harness.formatBrief.mockReturnValue('  Avoid: salesy hooks  ');

      const prepared = await prepareItem();

      expect(harness.resolveTextBrief).toHaveBeenCalledWith({
        brandId: 'brand-1',
        contentType: 'post',
        organizationId: 'org-1',
        platform: undefined,
        topic: 'launch',
        userId: 'user-1',
      });
      expect(prepared.context.brandVoice).toBe('Avoid: salesy hooks');
      expect(prepared.context.platforms).toEqual([]);
    });

    it('flags the item for review when the brand rules fell back to the default packs', async () => {
      harness.resolveTextBrief.mockResolvedValue({
        receipts: { brandOs: 'none', fallback: 'default_packs' },
      });
      harness.formatBrief.mockReturnValue('Default pack voice');

      const prepared = (await prepareItem()) as {
        context: { brandRulesNotice?: string; brandVoice: string };
      };

      expect(prepared.context.brandVoice).toBe('Default pack voice');
      expect(prepared.context.brandRulesNotice).toContain(
        "Genfeed's default style",
      );
    });

    it('fails the item instead of writing with no rules when brand access is refused', async () => {
      harness.resolveTextBrief.mockRejectedValue(
        new Error('Brand access denied'),
      );

      await expect(prepareItem()).rejects.toThrow('Brand access denied');
    });
  });
});
