import { BatchWorkflowExecutionService } from '@api/collections/workflows/services/batch-workflow-execution.service';
import type { BatchWorkflowResultsService } from '@api/collections/workflows/services/batch-workflow-results.service';
import type { WorkflowGenerationAdmissionPlanService } from '@api/collections/workflows/services/workflow-generation-admission-plan.service';
import type { WorkflowInputAssetResolverService } from '@api/collections/workflows/services/workflow-input-asset-resolver.service';
import type { WorkflowsService } from '@api/collections/workflows/services/workflows.service';
import type { SystemWorkflowRunnerService } from '@api/collections/workflows/system-workflow-runner.service';
import { BusinessLogicException } from '@api/exceptions/business-logic.exception';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { SystemWorkflowDispatchClass } from '@genfeedai/contracts/queue';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { BadRequestException } from '@nestjs/common';

type Ingredient = { id: string; isDeleted: boolean; organizationId: string };
type QueuedExecution = {
  execution: Record<string, unknown>;
  options: Record<string, unknown>;
};

/**
 * In-memory ingredients and tenant workflows, plus a system runner that
 * keeps its registered graphs and queued executions.
 */
function setup() {
  const ingredients: Ingredient[] = [
    { id: 'ingredient-1', isDeleted: false, organizationId: 'org-1' },
    { id: 'ingredient-2', isDeleted: false, organizationId: 'org-1' },
    { id: 'video-ingredient-1', isDeleted: false, organizationId: 'org-1' },
    { id: 'ingredient-deleted', isDeleted: true, organizationId: 'org-1' },
    {
      id: 'ingredient-other-tenant',
      isDeleted: false,
      organizationId: 'org-2',
    },
  ];
  const registered: { canonicalId: string }[] = [];
  const queued: QueuedExecution[] = [];
  const prisma = {
    ingredient: {
      count: async ({
        where,
      }: {
        where: {
          id: { in: string[] };
          isDeleted: boolean;
          organizationId: string;
        };
      }) =>
        ingredients.filter(
          (ingredient) =>
            where.id.in.includes(ingredient.id) &&
            ingredient.isDeleted === where.isDeleted &&
            ingredient.organizationId === where.organizationId,
        ).length,
    },
  };
  const workflows = {
    findOwnedOrThrow: async (id: string, scope: { organizationId: string }) => {
      if (id !== 'workflow-1' || scope.organizationId !== 'org-1') {
        throw new NotFoundException('Workflow');
      }
      return {
        brandId: 'brand-1',
        id: 'workflow-1',
        inputVariables: [
          { key: 'sourceImage', label: 'Image', required: true, type: 'image' },
          {
            key: 'motionPrompt',
            label: 'Motion',
            required: true,
            type: 'text',
          },
          { key: 'caption', label: 'Caption', required: false, type: 'text' },
        ],
        versionId: 'version-1',
      };
    },
  };
  const resolver = {
    resolveMany: vi.fn(async (inputs: { value: string }[]) =>
      inputs.map(({ value }) =>
        value.startsWith('http')
          ? value
          : `https://cdn.example/images/${value}`,
      ),
    ),
  };
  const admissionPlan = { quoteRun: vi.fn() };
  const runner = {
    enqueueWorkflow: async (
      execution: Record<string, unknown>,
      options: Record<string, unknown>,
    ) => {
      queued.push({ execution, options });
      return {
        executionId: `parent-execution-${queued.length}`,
        status: 'PENDING',
      };
    },
    registerWorkflow: (graph: { canonicalId: string }) => {
      registered.push(graph);
    },
  };
  const service = new BatchWorkflowExecutionService(
    asPrismaService(prisma),
    workflows as unknown as WorkflowsService,
    runner as unknown as SystemWorkflowRunnerService,
    resolver as unknown as WorkflowInputAssetResolverService,
    admissionPlan as unknown as WorkflowGenerationAdmissionPlanService,
    {} as unknown as BatchWorkflowResultsService,
  );
  return { admissionPlan, queued, registered, resolver, service };
}

const batch = (ingredientIds: string[], workflowId = 'workflow-1') => ({
  ingredientIds,
  organizationId: 'org-1',
  userId: 'user-1',
  workflowId,
});

describe('BatchWorkflowExecutionService', () => {
  it('registers one fixed hidden parent graph', () => {
    const { registered, service } = setup();

    service.onModuleInit();

    expect(registered).toEqual([
      expect.objectContaining({ canonicalId: 'workflow.batch.execute' }),
    ]);
  });

  it('pins the selected tenant workflow version in the parent execution', async () => {
    const { queued, service } = setup();

    await expect(
      service.startBatchExecution(batch(['ingredient-1', 'ingredient-2'])),
    ).resolves.toBe('parent-execution-1');

    expect(queued).toEqual([
      {
        execution: expect.objectContaining({
          canonicalId: 'workflow.batch.execute',
          inputValues: {
            childWorkflowId: 'workflow-1',
            childWorkflowVersionId: 'version-1',
            items: ['ingredient-1', 'ingredient-2'],
            itemInputKey: 'ingredientId',
            baseInput: {},
          },
          organizationId: 'org-1',
          userId: 'user-1',
        }),
        options: expect.objectContaining({
          dispatchClass: SystemWorkflowDispatchClass.INTERACTIVE,
        }),
      },
    ]);
  });

  it('records the brand of the workflow it repeats', async () => {
    const { queued, service } = setup();

    await service.startBatchExecution(batch(['ingredient-1']));

    expect(queued[0]?.execution).toMatchObject({
      metadata: { brandId: 'brand-1' },
    });
  });

  it('does not run another organization’s workflow', async () => {
    const { queued, service } = setup();

    await expect(
      service.startBatchExecution(batch(['ingredient-1'], 'workflow-foreign')),
    ).rejects.toThrow('Workflow not found');
    expect(queued).toEqual([]);
  });

  it.each([
    ['outside the tenant', 'ingredient-other-tenant'],
    ['soft-deleted', 'ingredient-deleted'],
  ])('fails before execution when an ingredient is %s', async (_label, id) => {
    const { queued, service } = setup();

    await expect(
      service.startBatchExecution(batch(['ingredient-1', id])),
    ).rejects.toThrow(BadRequestException);
    expect(queued).toEqual([]);
  });

  it('rejects duplicate ingredients instead of executing the same effect twice', async () => {
    const { queued, service } = setup();

    await expect(
      service.startBatchExecution(batch(['ingredient-1', 'ingredient-1'])),
    ).rejects.toThrow('Duplicate ingredientIds are not allowed');
    expect(queued).toEqual([]);
  });

  it('runs a single video input, the shape a per-item retry sends', async () => {
    const { queued, service } = setup();

    await expect(
      service.startBatchExecution(batch(['video-ingredient-1'])),
    ).resolves.toBe('parent-execution-1');

    expect(queued).toEqual([
      expect.objectContaining({
        execution: expect.objectContaining({
          inputValues: expect.objectContaining({
            items: ['video-ingredient-1'],
          }),
          metadata: {
            batchExecution: expect.objectContaining({ itemCount: 1 }),
            brandId: 'brand-1',
          },
        }),
      }),
    ]);
  });

  it('refuses a batch with no inputs', async () => {
    const { service } = setup();

    await expect(service.startBatchExecution(batch([]))).rejects.toThrow(
      'At least one ingredientId is required',
    );
  });

  describe('over a list of items', () => {
    const items = (overrides: Record<string, unknown> = {}) => ({
      baseInput: { motionPrompt: 'slow push in' },
      itemInputKey: 'sourceImage',
      items: ['asset-1', 'https://cdn.example/a.png', 'asset-3'],
      organizationId: 'org-1',
      userId: 'user-1',
      workflowId: 'workflow-1',
      ...overrides,
    });

    it('feeds each item to the named input and keeps the shared inputs', async () => {
      const { queued, resolver, service } = setup();

      await expect(service.startItemBatchExecution(items())).resolves.toBe(
        'parent-execution-1',
      );

      expect(resolver.resolveMany).toHaveBeenCalledWith(
        expect.arrayContaining([
          { inputKey: 'sourceImage', type: 'image', value: 'asset-1' },
        ]),
        'org-1',
      );
      expect(queued[0]?.execution).toMatchObject({
        inputValues: {
          baseInput: { motionPrompt: 'slow push in' },
          childWorkflowId: 'workflow-1',
          childWorkflowVersionId: 'version-1',
          itemInputKey: 'sourceImage',
          items: [
            'https://cdn.example/images/asset-1',
            'https://cdn.example/a.png',
            'https://cdn.example/images/asset-3',
          ],
        },
        metadata: { batchExecution: expect.objectContaining({ itemCount: 3 }) },
      });
    });

    it('takes a list of texts for a text input', async () => {
      const { queued, service } = setup();

      await service.startItemBatchExecution(
        items({
          baseInput: { sourceImage: 'asset-9', motionPrompt: 'x' },
          itemInputKey: 'caption',
          items: ['one', 'two'],
        }),
      );

      expect(queued[0]?.execution).toMatchObject({
        inputValues: {
          baseInput: {
            motionPrompt: 'x',
            sourceImage: 'https://cdn.example/images/asset-9',
          },
          items: ['one', 'two'],
        },
      });
    });

    it('names the declared inputs when the key is not one of them', async () => {
      const { service } = setup();

      await expect(
        service.startItemBatchExecution(items({ itemInputKey: 'nope' })),
      ).rejects.toThrow('Its inputs: sourceImage, motionPrompt, caption');
    });

    it('lists the required inputs the shared values leave out', async () => {
      const { queued, service } = setup();

      await expect(
        service.startItemBatchExecution(items({ baseInput: {} })),
      ).rejects.toThrow('Missing required workflow inputs: motionPrompt');
      expect(queued).toEqual([]);
    });

    it('refuses an empty list and more than 100 items', async () => {
      const { service } = setup();

      await expect(
        service.startItemBatchExecution(items({ items: [] })),
      ).rejects.toThrow('At least one item is required');
      await expect(
        service.startItemBatchExecution(
          items({ items: Array.from({ length: 101 }, (_, i) => `a-${i}`) }),
        ),
      ).rejects.toThrow('at most 100 items');
    });

    it('quotes one item and the whole batch without starting a run', async () => {
      const { admissionPlan, queued, service } = setup();
      admissionPlan.quoteRun.mockResolvedValue({
        breakdown: [],
        totalCredits: 40,
      });

      await expect(service.quoteItemBatch(items())).resolves.toEqual({
        itemCount: 3,
        oneItemCredits: 40,
        totalCredits: 120,
      });

      expect(admissionPlan.quoteRun).toHaveBeenCalledWith(
        expect.objectContaining({
          trigger: expect.objectContaining({
            data: {
              motionPrompt: 'slow push in',
              sourceImage: 'https://cdn.example/images/asset-1',
            },
          }),
          workflowVersionId: 'version-1',
        }),
      );
      expect(queued).toEqual([]);
    });

    it('says the price is unavailable when the quote cannot be compiled', async () => {
      const { admissionPlan, service } = setup();
      admissionPlan.quoteRun.mockRejectedValue(
        new BusinessLogicException(
          'Workflow selected media operations are unresolved: video-gen',
        ),
      );

      await expect(service.quoteItemBatch(items())).resolves.toEqual({
        itemCount: 3,
        oneItemCredits: null,
        reason: 'Workflow selected media operations are unresolved: video-gen',
        totalCredits: null,
      });
    });

    it('does not promise a total that leaves a step out', async () => {
      const { admissionPlan, service } = setup();
      admissionPlan.quoteRun.mockResolvedValue({
        breakdown: [
          { credits: 40, nodeId: 'clip' },
          { credits: null, nodeId: 'lip-sync' },
        ],
        totalCredits: 40,
      });

      await expect(service.quoteItemBatch(items())).resolves.toEqual({
        itemCount: 3,
        oneItemCredits: null,
        reason: 'The price of step lip-sync cannot be known before the run.',
        totalCredits: null,
      });
    });
  });
});
