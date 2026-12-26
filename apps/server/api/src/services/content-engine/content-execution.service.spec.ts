import { InsufficientCreditsException } from '@api/exceptions/business-logic.exception';
import { ContentExecutionService } from '@api/services/content-engine/content-execution.service';
import { actionContractFor } from '@api/shared/testing/action-contract.fixture';
import { createStepChargeLedger } from '@api/shared/testing/step-charge-ledger.fixture';
import { getActionDefinition } from '@genfeedai/actions';
import {
  ActivitySource,
  ContentPlanItemStatus,
  ContentPlanItemType,
  ContentPlanStatus,
  ImageTaskModel,
  VideoTaskModel,
} from '@genfeedai/contracts';
import { MODEL_KEYS } from '@genfeedai/contracts/constants';
import { compileActionContract } from '@genfeedai/workflows/engine';
import { createMockLogger, type MockLogger } from '@libs/logger/logger.mock';

function makeItem(overrides: Record<string, unknown> = {}) {
  return {
    id: 'test-object-id',
    pipelineSteps: [],
    plan: 'test-object-id',
    platforms: ['instagram'],
    prompt: 'Write about cats',
    skillSlug: 'content-writing',
    topic: 'cats',
    type: ContentPlanItemType.SKILL,
    ...overrides,
  };
}

describe('ContentExecutionService', () => {
  let service: ContentExecutionService;
  let mockContentPlansService: Record<string, ReturnType<typeof vi.fn>>;
  let mockContentPlanItemsService: Record<string, ReturnType<typeof vi.fn>>;
  let mockReviewablePostsService: Record<string, ReturnType<typeof vi.fn>>;
  let mockSkillExecutorService: Record<string, ReturnType<typeof vi.fn>>;
  let mockContentOrchestrationService: Record<string, ReturnType<typeof vi.fn>>;
  let mockContextAssemblyService: Record<string, ReturnType<typeof vi.fn>>;
  let mockLogger: MockLogger;

  const orgId = 'test-object-id';
  const brandId = 'test-object-id';
  const userId = 'test-object-id';
  const planId = 'test-object-id';

  const mockPost = { id: 'test-object-id' };

  beforeEach(() => {
    mockContentPlansService = {
      pauseForUsage: vi.fn(),
      getByIdOrFail: vi.fn().mockResolvedValue({ id: planId }),
      incrementExecutedCount: vi.fn().mockResolvedValue(undefined),
      updateStatus: vi.fn().mockResolvedValue(undefined),
    };

    mockContentPlanItemsService = {
      getByIdOrFail: vi.fn(),
      listPendingByPlan: vi.fn().mockResolvedValue([]),
      updateStatus: vi.fn().mockResolvedValue(undefined),
    };

    mockReviewablePostsService = {
      create: vi.fn().mockResolvedValue(mockPost),
      findByIdempotencyKey: vi.fn().mockResolvedValue(null),
      requireOwnedPost: vi.fn().mockResolvedValue(mockPost),
    };

    mockSkillExecutorService = {
      execute: vi.fn(),
    };

    mockContentOrchestrationService = {
      generateAndPublish: vi.fn(),
    };

    mockContextAssemblyService = {
      assembleContext: vi.fn().mockResolvedValue({
        brandId,
        brandName: 'Acme',
        layersUsed: ['brandIdentity'],
        voice: { tone: 'warm' },
      }),
    };

    mockLogger = createMockLogger();

    service = new ContentExecutionService(
      mockContentPlansService as never,
      mockContentPlanItemsService as never,
      mockReviewablePostsService as never,
      mockSkillExecutorService as never,
      mockContentOrchestrationService as never,
      mockContextAssemblyService as never,
      mockLogger,
    );
  });

  async function executePlanAtomically(
    organizationId: string,
    targetBrandId: string,
    targetPlanId: string,
    targetUserId: string,
  ) {
    const prepared = await service.preparePlanExecution(
      organizationId,
      targetBrandId,
      targetPlanId,
      targetUserId,
    );
    // `preparePlanExecution` projects the pending items down to bare ids, so
    // the per-item action reloads each full record the way its node does.
    const pendingItems = (await mockContentPlanItemsService.listPendingByPlan
      .mock.results[0]?.value) as Array<Record<string, unknown>>;
    const results = [];
    for (const [index, item] of prepared.items.entries()) {
      mockContentPlanItemsService.getByIdOrFail.mockResolvedValueOnce(
        pendingItems[index],
      );
      results.push(
        await service.executeSingleItem(
          organizationId,
          targetBrandId,
          targetUserId,
          String(item.id),
        ),
      );
    }
    return service.finalizePlanExecution(
      organizationId,
      targetBrandId,
      targetPlanId,
      { results: results.map((result) => ({ result })) },
    );
  }

  describe('atomic plan execution actions', () => {
    it('passes the prepared plan through both contracts that receive it', async () => {
      const state = await service.preparePlanExecution(
        orgId,
        brandId,
        planId,
        userId,
      );
      actionContractFor(
        'content.production.engine.prepare-plan',
      ).validateOutput(state);
      const finalize = actionContractFor(
        'content.production.engine.finalize-plan',
      );
      const batch = { results: [] };
      finalize.validateInput({ batch, state });
      finalize.validateOutput({
        ...(await service.finalizePlanExecution(orgId, brandId, planId, batch)),
        status: 'processed',
      });
    });

    it('should validate the plan exists before executing', async () => {
      await executePlanAtomically(orgId, brandId, planId, userId);

      expect(mockContentPlansService.getByIdOrFail).toHaveBeenCalledWith(
        orgId,
        planId,
      );
    });

    it('should set plan status to EXECUTING at the start', async () => {
      await executePlanAtomically(orgId, brandId, planId, userId);

      expect(mockContentPlansService.updateStatus).toHaveBeenCalledWith(
        orgId,
        planId,
        ContentPlanStatus.EXECUTING,
      );
    });

    it('should return empty results with summary when no pending items', async () => {
      const result = await executePlanAtomically(
        orgId,
        brandId,
        planId,
        userId,
      );

      expect(result.results).toEqual([]);
      expect(result.summary).toEqual({
        completed: 0,
        failed: 0,
        paused: 0,
        total: 0,
      });
    });

    it('should set final status to COMPLETED when all items succeed', async () => {
      const item = makeItem();
      mockContentPlanItemsService.listPendingByPlan.mockResolvedValue([item]);
      mockSkillExecutorService.execute.mockResolvedValue({
        draft: {
          confidence: 0.9,
          content: 'hi',
          mediaUrls: [],
          metadata: {},
          type: 'text',
        },
        source: 'skill',
      });

      await executePlanAtomically(orgId, brandId, planId, userId);

      const updateStatusCalls = mockContentPlansService.updateStatus.mock.calls;
      const lastCall = updateStatusCalls[updateStatusCalls.length - 1];
      expect(lastCall).toEqual([orgId, planId, ContentPlanStatus.COMPLETED]);
    });

    it('should set final status to ACTIVE when all items fail', async () => {
      const item = makeItem();
      mockContentPlanItemsService.listPendingByPlan.mockResolvedValue([item]);
      mockSkillExecutorService.execute.mockRejectedValue(
        new Error('skill error'),
      );

      await executePlanAtomically(orgId, brandId, planId, userId);

      const updateStatusCalls = mockContentPlansService.updateStatus.mock.calls;
      const lastCall = updateStatusCalls[updateStatusCalls.length - 1];
      expect(lastCall).toEqual([orgId, planId, ContentPlanStatus.ACTIVE]);
    });

    it('should set COMPLETED when at least one item succeeds (mixed results)', async () => {
      const item1 = makeItem();
      const item2 = makeItem();
      mockContentPlanItemsService.listPendingByPlan.mockResolvedValue([
        item1,
        item2,
      ]);

      mockSkillExecutorService.execute
        .mockResolvedValueOnce({
          draft: {
            confidence: 0.9,
            content: 'hi',
            mediaUrls: [],
            metadata: {},
            type: 'text',
          },
          source: 'skill',
        })
        .mockRejectedValueOnce(new Error('fail'));

      const result = await executePlanAtomically(
        orgId,
        brandId,
        planId,
        userId,
      );

      expect(result.summary).toMatchObject({
        completed: 1,
        failed: 1,
        total: 2,
      });

      const updateStatusCalls = mockContentPlansService.updateStatus.mock.calls;
      const lastCall = updateStatusCalls[updateStatusCalls.length - 1];
      expect(lastCall[2]).toBe(ContentPlanStatus.COMPLETED);
    });

    it('pauses the plan for the cheapest item the wallet could not cover', async () => {
      const items = [makeItem(), makeItem(), makeItem()];
      mockContentPlanItemsService.listPendingByPlan.mockResolvedValue(items);
      mockSkillExecutorService.execute
        .mockRejectedValueOnce(new InsufficientCreditsException(8, 1))
        .mockRejectedValueOnce(new InsufficientCreditsException(2, 1))
        .mockRejectedValueOnce(new Error('provider down'));

      const result = await executePlanAtomically(
        orgId,
        brandId,
        planId,
        userId,
      );

      expect(result.summary).toEqual({
        completed: 0,
        failed: 1,
        paused: 2,
        total: 3,
      });
      expect(mockContentPlansService.pauseForUsage).toHaveBeenCalledWith(
        orgId,
        planId,
        2,
      );
      // Nothing closes or restarts the plan after the pause.
      expect(mockContentPlansService.updateStatus.mock.calls).toEqual([
        [orgId, planId, ContentPlanStatus.EXECUTING],
      ]);
      // A refused item goes back in line instead of failing for good.
      expect(mockContentPlanItemsService.updateStatus).toHaveBeenCalledWith(
        orgId,
        String(items[0]?.id),
        ContentPlanItemStatus.PENDING,
      );
      const definition = getActionDefinition(
        'content.production.engine.finalize-plan',
      );
      if (!definition) throw new Error('missing finalize-plan contract');
      expect(() =>
        compileActionContract(definition.id, {
          inputSchema: definition.inputSchema as Record<string, unknown>,
          outputSchema: definition.outputSchema as Record<string, unknown>,
        }).validateOutput({ ...result, status: 'processed' }, {
          executionId: 'execution-1',
          nodeId: 'finalize',
        } as never),
      ).not.toThrow();
    });

    it('should increment executed count for each completed item', async () => {
      const item = makeItem();
      mockContentPlanItemsService.listPendingByPlan.mockResolvedValue([item]);
      mockSkillExecutorService.execute.mockResolvedValue({
        draft: {
          confidence: 0.9,
          content: 'hi',
          mediaUrls: [],
          metadata: {},
          type: 'text',
        },
        source: 'skill',
      });

      await executePlanAtomically(orgId, brandId, planId, userId);

      expect(
        mockContentPlansService.incrementExecutedCount,
      ).toHaveBeenCalledWith(orgId, planId);
    });

    it('should propagate error when plan is not found', async () => {
      mockContentPlansService.getByIdOrFail.mockRejectedValue(
        new Error('Plan not found'),
      );

      await expect(
        executePlanAtomically(orgId, brandId, planId, userId),
      ).rejects.toThrow('Plan not found');
    });
  });

  describe('executeSingleItem', () => {
    it('should fetch the item and execute it', async () => {
      const item = makeItem();
      const itemId = String(item.id);
      mockContentPlanItemsService.getByIdOrFail.mockResolvedValue(item);
      mockSkillExecutorService.execute.mockResolvedValue({
        draft: {
          confidence: 0.9,
          content: 'hi',
          mediaUrls: [],
          metadata: {},
          type: 'text',
        },
        source: 'skill',
      });

      const result = await service.executeSingleItem(
        orgId,
        brandId,
        userId,
        itemId,
      );

      expect(mockContentPlanItemsService.getByIdOrFail).toHaveBeenCalledWith(
        orgId,
        itemId,
      );
      expect(result.status).toBe(ContentPlanItemStatus.COMPLETED);
      expect(result.itemId).toBe(itemId);
    });

    it('should increment plan executed count on success', async () => {
      const item = makeItem();
      const itemId = String(item.id);
      mockContentPlanItemsService.getByIdOrFail.mockResolvedValue(item);
      mockSkillExecutorService.execute.mockResolvedValue({
        draft: {
          confidence: 0.9,
          content: 'hi',
          mediaUrls: [],
          metadata: {},
          type: 'text',
        },
        source: 'skill',
      });

      await service.executeSingleItem(orgId, brandId, userId, itemId);

      expect(
        mockContentPlansService.incrementExecutedCount,
      ).toHaveBeenCalledWith(orgId, String(item.plan));
    });

    it('should not increment plan count on failure', async () => {
      const item = makeItem();
      const itemId = String(item.id);
      mockContentPlanItemsService.getByIdOrFail.mockResolvedValue(item);
      mockSkillExecutorService.execute.mockRejectedValue(new Error('fail'));

      const result = await service.executeSingleItem(
        orgId,
        brandId,
        userId,
        itemId,
      );

      expect(result.status).toBe(ContentPlanItemStatus.FAILED);
      expect(
        mockContentPlansService.incrementExecutedCount,
      ).not.toHaveBeenCalled();
    });

    describe('when the item is run again', () => {
      const itemId = 'item-1';
      let savedPosts: Array<{ id: string; isDeleted: boolean; key: string }>;
      let storedItem: Record<string, unknown>;
      let isCompletionFailing: boolean;

      beforeEach(() => {
        isCompletionFailing = false;
        savedPosts = [];
        storedItem = makeItem({
          id: itemId,
          status: ContentPlanItemStatus.PENDING,
        });
        mockContentPlanItemsService.getByIdOrFail.mockImplementation(
          async () => ({ ...storedItem }),
        );
        mockContentPlanItemsService.updateStatus.mockImplementation(
          async (_org: string, _id: string, status: string, updates = {}) => {
            if (
              isCompletionFailing &&
              status === ContentPlanItemStatus.COMPLETED
            ) {
              throw new Error('database unavailable');
            }
            storedItem = { ...storedItem, ...updates, status };
          },
        );
        mockReviewablePostsService.findByIdempotencyKey.mockImplementation(
          async (_org: string, _brand: string, key: string) =>
            savedPosts.find((post) => post.key === key) ?? null,
        );
        mockReviewablePostsService.create.mockImplementation(
          async ({ idempotencyKey }: { idempotencyKey: string }) => {
            const post = {
              id: `post-${savedPosts.length + 1}`,
              isDeleted: false,
              key: idempotencyKey,
            };
            savedPosts.push(post);
            return post;
          },
        );
        mockSkillExecutorService.execute.mockResolvedValue({
          draft: { content: 'hi', mediaUrls: [], metadata: {}, type: 'text' },
        });
      });

      const run = () =>
        service.executeSingleItem(orgId, brandId, userId, itemId);

      it('completes with the saved post instead of generating again', async () => {
        isCompletionFailing = true;
        expect((await run()).status).toBe(ContentPlanItemStatus.FAILED);

        isCompletionFailing = false;
        const retried = await run();

        expect(retried).toEqual({
          itemId,
          postId: 'post-1',
          status: ContentPlanItemStatus.COMPLETED,
        });
        expect(storedItem).toMatchObject({
          postId: 'post-1',
          status: ContentPlanItemStatus.COMPLETED,
        });
        expect(mockSkillExecutorService.execute).toHaveBeenCalledTimes(1);
        expect(
          mockContentPlansService.incrementExecutedCount,
        ).toHaveBeenCalledTimes(1);
      });

      describe('after the post could not be saved', () => {
        let ledger: ReturnType<typeof createStepChargeLedger>;

        beforeEach(() => {
          ledger = createStepChargeLedger({ balance: 20 });
          // The skill charges its work against the charge scope it is given.
          mockSkillExecutorService.execute.mockImplementation(
            async (
              _slug: string,
              _context: unknown,
              _params: unknown,
              _userId: string,
              options: { chargeScope?: string } = {},
            ) => {
              await ledger.workCharge.run(
                {
                  credits: 8,
                  description: 'Post',
                  organizationId: orgId,
                  source: ActivitySource.POST,
                  userId,
                  workloadId: `${options.chargeScope ?? `run-${ledger.charges.length}`}:skill`,
                  workloadType: 'skill',
                },
                async () => undefined,
              );
              return {
                draft: {
                  content: 'hi',
                  mediaUrls: [],
                  metadata: {},
                  type: 'text',
                },
              };
            },
          );
          mockReviewablePostsService.create.mockRejectedValueOnce(
            new Error('database unavailable'),
          );
        });

        it('does not charge the generated item again on retry', async () => {
          expect((await run()).status).toBe(ContentPlanItemStatus.FAILED);
          expect(ledger.charges).toEqual([8]);

          const retried = await run();

          expect(retried.status).toBe(ContentPlanItemStatus.COMPLETED);
          expect(ledger.charges).toEqual([8]);
          expect(ledger.balance()).toBe(12);
        });

        it('charges again once the item was edited', async () => {
          await run();
          storedItem = { ...storedItem, prompt: 'Write about dogs' };

          await run();

          expect(ledger.charges).toEqual([8, 8]);
        });
      });

      it('does not count a completed item twice', async () => {
        await run();
        await run();

        expect(mockSkillExecutorService.execute).toHaveBeenCalledTimes(1);
        expect(
          mockContentPlansService.incrementExecutedCount,
        ).toHaveBeenCalledTimes(1);
      });

      it('refuses before generating when the saved post was deleted', async () => {
        await run();
        savedPosts[0].isDeleted = true;

        const result = await run();

        expect(result.status).toBe(ContentPlanItemStatus.FAILED);
        expect(result.error).toContain('was deleted');
        expect(mockSkillExecutorService.execute).toHaveBeenCalledTimes(1);
      });
    });

    it('should throw when item is not found', async () => {
      mockContentPlanItemsService.getByIdOrFail.mockRejectedValue(
        new Error('Item not found'),
      );

      await expect(
        service.executeSingleItem(orgId, brandId, userId, 'bad-id'),
      ).rejects.toThrow('Item not found');
    });
  });

  describe('executeItem (SKILL type)', () => {
    it('should set item status to EXECUTING, then COMPLETED on success', async () => {
      const item = makeItem({ skillSlug: 'seo-blog' });
      mockContentPlanItemsService.listPendingByPlan.mockResolvedValue([item]);
      mockSkillExecutorService.execute.mockResolvedValue({
        draft: {
          confidence: 0.95,
          content: 'blog post',
          mediaUrls: [],
          metadata: {},
          type: 'text',
        },
        source: 'skill',
      });

      await executePlanAtomically(orgId, brandId, planId, userId);

      expect(mockContentPlanItemsService.updateStatus).toHaveBeenCalledWith(
        orgId,
        String(item.id),
        ContentPlanItemStatus.EXECUTING,
      );
      expect(mockContentPlanItemsService.updateStatus).toHaveBeenCalledWith(
        orgId,
        String(item.id),
        ContentPlanItemStatus.COMPLETED,
        expect.objectContaining({ postId: mockPost.id }),
      );
    });

    it('should use default skill slug "content-writing" when skillSlug is not set', async () => {
      const item = makeItem({ skillSlug: undefined });
      mockContentPlanItemsService.listPendingByPlan.mockResolvedValue([item]);
      mockSkillExecutorService.execute.mockResolvedValue({
        draft: {
          confidence: 0.8,
          content: 'hi',
          mediaUrls: [],
          metadata: {},
          type: 'text',
        },
        source: 'skill',
      });

      await executePlanAtomically(orgId, brandId, planId, userId);

      expect(mockSkillExecutorService.execute).toHaveBeenCalledWith(
        'content-writing',
        expect.anything(),
        expect.anything(),
        userId,
        { chargeScope: expect.any(String) },
      );
    });

    it('gives the skill the brand voice resolved from assembled brand context', async () => {
      mockContentPlanItemsService.listPendingByPlan.mockResolvedValue([
        makeItem(),
      ]);
      mockSkillExecutorService.execute.mockResolvedValue({
        draft: {
          confidence: 0.8,
          content: 'hi',
          mediaUrls: [],
          metadata: {},
          type: 'text',
        },
        source: 'skill',
      });

      await executePlanAtomically(orgId, brandId, planId, userId);

      expect(mockContextAssemblyService.assembleContext).toHaveBeenCalledWith(
        expect.objectContaining({
          brandId,
          layers: expect.objectContaining({
            brandGuidance: true,
            brandIdentity: true,
            ragContext: false,
          }),
          organizationId: orgId,
        }),
      );
      expect(mockSkillExecutorService.execute).toHaveBeenCalledWith(
        'content-writing',
        expect.objectContaining({ brandVoice: '## Brand Voice\n- Tone: warm' }),
        expect.anything(),
        userId,
        { chargeScope: expect.any(String) },
      );
    });

    it('passes an empty voice when the brand has no resolvable context', async () => {
      mockContextAssemblyService.assembleContext.mockResolvedValue(null);
      mockContentPlanItemsService.listPendingByPlan.mockResolvedValue([
        makeItem(),
      ]);
      mockSkillExecutorService.execute.mockResolvedValue({
        draft: {
          confidence: 0.8,
          content: 'hi',
          mediaUrls: [],
          metadata: {},
          type: 'text',
        },
        source: 'skill',
      });

      await executePlanAtomically(orgId, brandId, planId, userId);

      expect(mockSkillExecutorService.execute).toHaveBeenCalledWith(
        'content-writing',
        expect.objectContaining({ brandVoice: '' }),
        expect.anything(),
        userId,
        { chargeScope: expect.any(String) },
      );
    });

    it('should create a canonical reviewable post with correct fields', async () => {
      const item = makeItem({ platforms: ['twitter'], skillSlug: 'seo-blog' });
      mockContentPlanItemsService.listPendingByPlan.mockResolvedValue([item]);
      mockSkillExecutorService.execute.mockResolvedValue({
        draft: {
          confidence: 0.88,
          content: 'SEO blog content',
          mediaUrls: ['https://cdn.example.com/img.jpg'],
          metadata: { keywords: ['seo'] },
          type: 'text',
        },
        executionId: 'execution-seo-blog',
      });

      await executePlanAtomically(orgId, brandId, planId, userId);

      expect(mockReviewablePostsService.create).toHaveBeenCalledWith(
        expect.objectContaining({
          confidence: 0.88,
          content: 'SEO blog content',
          generatedBy: 'content-engine:seo-blog',
          platforms: ['twitter'],
          skillSlug: 'seo-blog',
          userId,
          workflowExecutionId: 'execution-seo-blog',
        }),
      );
    });

    it('should set item status to FAILED when skill executor throws', async () => {
      const item = makeItem();
      mockContentPlanItemsService.listPendingByPlan.mockResolvedValue([item]);
      mockSkillExecutorService.execute.mockRejectedValue(
        new Error('skill exploded'),
      );

      const result = await executePlanAtomically(
        orgId,
        brandId,
        planId,
        userId,
      );

      expect(result.results[0]).toMatchObject({
        error: 'skill exploded',
        status: ContentPlanItemStatus.FAILED,
      });
      expect(mockContentPlanItemsService.updateStatus).toHaveBeenCalledWith(
        orgId,
        String(item.id),
        ContentPlanItemStatus.FAILED,
        { error: 'skill exploded' },
      );
    });

    it('should handle non-Error thrown values gracefully', async () => {
      const item = makeItem();
      mockContentPlanItemsService.listPendingByPlan.mockResolvedValue([item]);
      mockSkillExecutorService.execute.mockRejectedValue('string error');

      const result = await executePlanAtomically(
        orgId,
        brandId,
        planId,
        userId,
      );

      expect(result.results[0].error).toBe('Unknown execution error');
    });
  });

  describe('executeItem (media pipeline type)', () => {
    const pipelineItem = makeItem({
      pipelineSteps: [
        {
          aspectRatio: '1:1',
          model: ImageTaskModel.FAL,
          prompt: 'a cat',
          type: 'text-to-image',
        },
        {
          duration: 5,
          imageUrl: 'https://cdn.example.com/cat.jpg',
          model: VideoTaskModel.HIGGSFIELD,
          type: 'image-to-video',
        },
      ],
      type: ContentPlanItemType.MEDIA_PIPELINE,
    });

    beforeEach(() => {
      mockContentPlanItemsService.listPendingByPlan.mockResolvedValue([
        pipelineItem,
      ]);
    });

    it('should call contentOrchestrationService.generateAndPublish with mapped steps', async () => {
      mockContentOrchestrationService.generateAndPublish.mockResolvedValue({
        postIds: [],
        status: 'completed',
        steps: [{ result: { url: 'https://cdn.example.com/video.mp4' } }],
      });

      await executePlanAtomically(orgId, brandId, planId, userId);

      expect(
        mockContentOrchestrationService.generateAndPublish,
      ).toHaveBeenCalledWith(
        expect.objectContaining({
          brandId,
          organizationId: orgId,
          platforms: pipelineItem.platforms,
          publishMode: 'none',
        }),
        { chargeScope: expect.any(String) },
      );
      expect(
        mockContentOrchestrationService.generateAndPublish.mock.calls[0][0],
      ).not.toHaveProperty('personaId');
    });

    it('should create a reviewable post with mediaUrls from pipeline steps', async () => {
      mockContentOrchestrationService.generateAndPublish.mockResolvedValue({
        postIds: [],
        status: 'completed',
        steps: [
          { result: { url: 'https://cdn.example.com/video.mp4' } },
          { result: null },
        ],
      });

      await executePlanAtomically(orgId, brandId, planId, userId);

      expect(mockReviewablePostsService.create).toHaveBeenCalledWith(
        expect.objectContaining({
          generatedBy: 'content-engine:media-pipeline',
          mediaUrls: ['https://cdn.example.com/video.mp4'],
          skillSlug: 'media-pipeline',
          userId,
        }),
      );
    });

    it('uses step-level content when item prompt and topic are absent', async () => {
      const item = makeItem({
        pipelineSteps: [
          {
            model: ImageTaskModel.FAL,
            prompt: 'Step-level review content',
            type: 'text-to-image',
          },
        ],
        prompt: undefined,
        topic: undefined,
        type: ContentPlanItemType.MEDIA_PIPELINE,
      });
      mockContentPlanItemsService.listPendingByPlan.mockResolvedValue([item]);
      mockContentOrchestrationService.generateAndPublish.mockResolvedValue({
        postIds: [],
        status: 'completed',
        steps: [{ result: { url: 'https://cdn.example.com/image.jpg' } }],
      });

      await executePlanAtomically(orgId, brandId, planId, userId);

      expect(mockReviewablePostsService.create).toHaveBeenCalledWith(
        expect.objectContaining({ content: 'Step-level review content' }),
      );
    });

    it('reuses only a post owned by the same organization and brand', async () => {
      mockContentOrchestrationService.generateAndPublish.mockResolvedValue({
        postIds: ['post-from-pipeline'],
        status: 'completed',
        steps: [],
      });
      mockReviewablePostsService.requireOwnedPost.mockResolvedValue({
        id: 'post-from-pipeline',
      });

      await executePlanAtomically(orgId, brandId, planId, userId);

      expect(mockReviewablePostsService.requireOwnedPost).toHaveBeenCalledWith(
        'post-from-pipeline',
        orgId,
        brandId,
      );
      expect(mockReviewablePostsService.create).not.toHaveBeenCalled();
    });

    it('should fail the item when pipeline status is "failed"', async () => {
      mockContentOrchestrationService.generateAndPublish.mockResolvedValue({
        postIds: [],
        status: 'failed',
        steps: [{ error: { message: 'Model timeout' } }],
      });

      const result = await executePlanAtomically(
        orgId,
        brandId,
        planId,
        userId,
      );

      expect(result.results[0]).toMatchObject({
        error: 'Model timeout',
        status: ContentPlanItemStatus.FAILED,
      });
    });

    it('should use fallback error message when pipeline fails with no step error', async () => {
      mockContentOrchestrationService.generateAndPublish.mockResolvedValue({
        postIds: [],
        status: 'failed',
        steps: [],
      });

      const result = await executePlanAtomically(
        orgId,
        brandId,
        planId,
        userId,
      );

      expect(result.results[0].error).toBe('Pipeline execution failed');
    });

    it('should throw when pipelineSteps is empty', async () => {
      const itemNoPipeline = makeItem({
        pipelineSteps: [],
        type: ContentPlanItemType.MEDIA_PIPELINE,
      });
      mockContentPlanItemsService.listPendingByPlan.mockResolvedValue([
        itemNoPipeline,
      ]);

      const result = await executePlanAtomically(
        orgId,
        brandId,
        planId,
        userId,
      );

      expect(result.results[0].status).toBe(ContentPlanItemStatus.FAILED);
      expect(result.results[0].error).toContain('at least one pipeline step');
    });

    it('should map text-to-speech pipeline step correctly', async () => {
      const item = makeItem({
        pipelineSteps: [
          {
            model: 'eleven_multilingual_v2',
            text: 'Hello world',
            type: 'text-to-speech',
            voiceId: 'voice-123',
          },
        ],
        type: ContentPlanItemType.MEDIA_PIPELINE,
      });
      mockContentPlanItemsService.listPendingByPlan.mockResolvedValue([item]);
      mockContentOrchestrationService.generateAndPublish.mockResolvedValue({
        postIds: [],
        status: 'completed',
        steps: [{ result: { url: 'https://cdn.example.com/audio.mp3' } }],
      });

      await executePlanAtomically(orgId, brandId, planId, userId);

      const callArgs =
        mockContentOrchestrationService.generateAndPublish.mock.calls[0][0];
      expect(callArgs.steps[0]).toMatchObject({
        text: 'Hello world',
        type: 'text-to-speech',
        voiceId: 'voice-123',
      });
    });

    it('passes a text-to-music step model through as its explicit registry model', async () => {
      const item = makeItem({
        pipelineSteps: [
          {
            duration: 30,
            model: MODEL_KEYS.FAL_LYRIA3_PRO,
            prompt: 'upbeat jazz',
            type: 'text-to-music',
          },
        ],
        type: ContentPlanItemType.MEDIA_PIPELINE,
      });
      mockContentPlanItemsService.listPendingByPlan.mockResolvedValue([item]);
      mockContentOrchestrationService.generateAndPublish.mockResolvedValue({
        postIds: [],
        status: 'completed',
        steps: [{ result: { url: 'https://cdn.example.com/music.mp3' } }],
      });

      await executePlanAtomically(orgId, brandId, planId, userId);

      const callArgs =
        mockContentOrchestrationService.generateAndPublish.mock.calls[0][0];
      expect(callArgs.steps[0]).toEqual({
        duration: 30,
        model: MODEL_KEYS.FAL_LYRIA3_PRO,
        prompt: 'upbeat jazz',
        type: 'text-to-music',
      });
    });

    it('should fall back to item.prompt when step.prompt is missing for unknown step type', async () => {
      const item = makeItem({
        pipelineSteps: [
          {
            model: ImageTaskModel.FAL,
            type: 'unknown-type',
          },
        ],
        prompt: 'fallback prompt',
        type: ContentPlanItemType.MEDIA_PIPELINE,
      });
      mockContentPlanItemsService.listPendingByPlan.mockResolvedValue([item]);
      mockContentOrchestrationService.generateAndPublish.mockResolvedValue({
        postIds: [],
        status: 'completed',
        steps: [{ result: { url: 'https://cdn.example.com/img.png' } }],
      });

      await executePlanAtomically(orgId, brandId, planId, userId);

      const callArgs =
        mockContentOrchestrationService.generateAndPublish.mock.calls[0][0];
      expect(callArgs.steps[0].prompt).toBe('fallback prompt');
    });
  });
});
