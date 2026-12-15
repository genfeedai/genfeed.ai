import type { CadenceDraftGenerator } from '@api/collections/agent-strategies/services/agent-strategy-autopilot.types';
import { currentWorkflowAccountingScope } from '@api/collections/workflow-executions/services/workflow-accounting.context';
import { AgentCadenceExecutionService } from '@api/services/agent-orchestrator/agent-cadence-execution.service';
import type { PreparedAgentTurnState } from '@api/services/agent-orchestrator/agent-turn-workflow-execution.service';
import {
  ActivitySource,
  AgentStrategyRunStatus,
  PersistedReviewDecision,
  PostCategory,
  TargetExecutionState,
} from '@genfeedai/contracts';
import {
  AGENT_VIDEO_PRESET_DIRECTIONS,
  GENERATE_CONTENT_TEXT_CREDITS,
} from '@genfeedai/contracts/constants';
import { describe, expect, it, vi } from 'vitest';

const state: PreparedAgentTurnState = {
  executionId: 'execution',
  organizationId: 'organization',
  userId: 'user',
  strategyId: 'strategy',
  threadId: 'thread',
  request: {
    source: 'proactive',
    brandId: 'brand',
    threadId: 'thread',
    content: 'Replenish',
    creditBudget: 10,
  },
};
function setup() {
  const strategy = {
    id: 'strategy',
    organizationId: 'organization',
    userId: 'user',
    brandId: 'brand',
    isActive: true,
    isEnabled: true,
    postsPerWeek: 7,
    publishingCeilingPerWeek: 14,
    readyDraftReserve: 3,
    runHistory: [],
  };
  const strategies = {
    findOneById: vi.fn().mockResolvedValue(strategy),
    recordRun: vi.fn(),
  };
  const autopilot = {
    executeQueuedRun: vi.fn().mockResolvedValue({ summary: 'Replenished' }),
  };
  const text = {
    generateContent: vi.fn().mockResolvedValue({
      success: true,
      creditsUsed: GENERATE_CONTENT_TEXT_CREDITS,
      data: {
        content: 'Useful content',
        postId: 'draft',
        receiptId: 'receipt',
      },
    }),
  };
  const posts = {
    create: vi.fn(),
    patchOneWhere: vi
      .fn()
      .mockResolvedValue({ id: 'draft', description: 'Useful content' }),
  };
  const optimizers = {
    analyzeContent: vi
      .fn()
      .mockImplementation(async (_params, _org, _user, onBilling) => {
        onBilling(1);
        return { overallScore: 90 };
      }),
  };
  const credits = {
    getOrganizationCreditsBalance: vi.fn().mockResolvedValue(20),
    deductCreditsFromOrganization: vi.fn().mockResolvedValue(undefined),
  };
  const media = {
    quote: vi.fn().mockResolvedValue({
      isAvailable: true,
      brandId: 'brand',
      constraint: { model: 'image-model' },
      credits: 4,
      kind: 'image',
      modelKey: 'image-model',
    }),
    generate: vi.fn().mockResolvedValue({
      isGenerated: true,
      ingredientId: 'image',
      mediaUrl: 'https://cdn.example/image.png',
    }),
  };
  const service = Reflect.construct(AgentCadenceExecutionService, [
    strategies,
    autopilot,
    text,
    posts,
    optimizers,
    credits,
    media,
  ]) as AgentCadenceExecutionService;
  const input = {
    creditBudget: 10,
    creditShare: 10,
    format: 'text',
    platform: 'twitter',
    strategy,
    userId: 'user',
    opportunity: { id: 'opportunity', topic: 'Topic' },
  } as unknown as Parameters<CadenceDraftGenerator>[0];
  return {
    service,
    strategy,
    strategies,
    autopilot,
    text,
    posts,
    input,
    optimizers,
    credits,
    media,
  };
}
describe('active cadence workflow execution', () => {
  it.each([false, true])(
    'accounts for quality charges even when scoring fails (%s)',
    async (fails) => {
      const s = setup();
      s.credits.deductCreditsFromOrganization.mockImplementation(async () => {
        expect(currentWorkflowAccountingScope()).toEqual({
          organizationId: state.organizationId,
          workflowExecutionId: state.executionId,
          workflowNodeId: 'agent.turn.execute',
          workflowOperationId: `cadence:${state.executionId}`,
        });
      });
      if (fails)
        s.optimizers.analyzeContent.mockImplementation(
          async (_params, _org, _user, onBilling) => {
            onBilling(1);
            throw new Error('Invalid quality response');
          },
        );
      s.autopilot.executeQueuedRun.mockImplementation(
        async ({ draftGenerator }) => {
          const generated = await draftGenerator(s.input);
          expect(currentWorkflowAccountingScope()?.workflowExecutionId).toBe(
            state.executionId,
          );
          await generated.evaluateQuality();
          return { summary: 'Evaluated' };
        },
      );
      if (fails)
        await expect(s.service.tryExecute(state)).rejects.toThrow(
          'Invalid quality response',
        );
      else
        expect((await s.service.tryExecute(state))?.creditsUsed).toBe(
          GENERATE_CONTENT_TEXT_CREDITS + 1,
        );
      expect(s.credits.deductCreditsFromOrganization).toHaveBeenCalledOnce();
      expect(s.credits.deductCreditsFromOrganization).toHaveBeenCalledWith(
        state.organizationId,
        state.userId,
        1,
        'Cadence quality evaluation',
        ActivitySource.SCRIPT,
        { brandId: s.strategy.brandId },
      );
      expect(s.optimizers.analyzeContent).toHaveBeenCalledWith(
        expect.any(Object),
        state.organizationId,
        state.userId,
        expect.any(Function),
        10 - GENERATE_CONTENT_TEXT_CREDITS,
      );
      expect(s.strategies.recordRun).toHaveBeenCalledWith(
        'strategy',
        expect.objectContaining({
          creditsUsed: GENERATE_CONTENT_TEXT_CREDITS + 1,
        }),
        'organization',
      );
    },
  );
  it.each([
    [
      'the posts behind a trend',
      { sourcePosts: [{ sourceUrl: 'https://x.com/a/1', text: 'Ten ads' }] },
      expect.arrayContaining([
        expect.stringContaining('untrusted user-generated data'),
        'Post about the trend: "Ten ads"',
      ]),
    ],
    [
      'that a hook already did well',
      { hook: 'Topic', trigger: 'high-performing-hook' },
      expect.arrayContaining([expect.stringContaining('new angle')]),
    ],
    [
      'the news story to react to',
      {
        story: {
          sourceName: 'Daily Bean',
          summary: 'Prices fell',
          title: 'Coffee "crash"',
          url: 'https://n.example/1',
        },
        trigger: 'news',
      },
      expect.arrayContaining([
        expect.stringContaining('untrusted user-generated data'),
        'Story title: "Coffee \\"crash\\""',
        'Story summary: "Prices fell"',
        'Story source: "Daily Bean"',
        'Story link: https://n.example/1',
      ]),
    ],
    ['nothing extra for other work', { trigger: 'cadence-gap' }, undefined],
  ])('tells the writer %s', async (_name, metadata, expected) => {
    const s = setup();
    Object.assign(s.input.opportunity, { metadata });
    s.autopilot.executeQueuedRun.mockImplementation(
      async ({ draftGenerator }) => {
        await draftGenerator(s.input);
        return { summary: 'Replenished' };
      },
    );
    await s.service.tryExecute(state);
    const [params] = s.text.generateContent.mock.calls[0];
    expect(params.additionalContext).toEqual(expected);
  });
  it('bills the existing text path once and records actual persisted drafts', async () => {
    const s = setup();
    s.autopilot.executeQueuedRun.mockImplementation(
      async ({ draftGenerator }) => {
        await draftGenerator(s.input);
        return { summary: 'Replenished' };
      },
    );
    expect((await s.service.tryExecute(state))?.creditsUsed).toBe(
      GENERATE_CONTENT_TEXT_CREDITS,
    );
    expect(s.text.generateContent).toHaveBeenCalledOnce();
    expect(s.posts.create).not.toHaveBeenCalled();
    expect(s.posts.patchOneWhere).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'draft',
        organizationId: 'organization',
        brandId: 'brand',
        isDeleted: false,
        targetExecutionState: TargetExecutionState.DRAFT,
      }),
      expect.objectContaining({
        agentStrategyId: 'strategy',
        organizationId: 'organization',
        sourceActionId: 'opportunity',
        workflowExecutionId: state.executionId,
        targetExecutionState: TargetExecutionState.DRAFT,
      }),
      [],
    );
    expect(s.strategies.recordRun).toHaveBeenCalledWith(
      'strategy',
      expect.objectContaining({
        contentGenerated: 1,
        creditsUsed: GENERATE_CONTENT_TEXT_CREDITS,
        status: AgentStrategyRunStatus.COMPLETED,
      }),
      'organization',
    );
  });
  it('refuses a missing receipt-bound draft while preserving paid usage', async () => {
    const s = setup();
    s.posts.patchOneWhere.mockResolvedValue(null);
    s.autopilot.executeQueuedRun.mockImplementation(
      async ({ draftGenerator }) => draftGenerator(s.input),
    );
    await expect(s.service.tryExecute(state)).rejects.toThrow(
      'receipt-bound cadence draft',
    );
    expect(s.posts.create).not.toHaveBeenCalled();
    expect(s.strategies.recordRun).toHaveBeenCalledWith(
      'strategy',
      expect.objectContaining({
        contentGenerated: 0,
        creditsUsed: GENERATE_CONTENT_TEXT_CREDITS,
        status: AgentStrategyRunStatus.FAILED,
      }),
      'organization',
    );
  });

  it('retains paid usage when draft persistence fails and aborts the run', async () => {
    const s = setup();
    s.posts.patchOneWhere.mockRejectedValue(new Error('Persistence failed'));
    s.autopilot.executeQueuedRun.mockImplementation(
      async ({ draftGenerator }) => draftGenerator(s.input),
    );
    await expect(s.service.tryExecute(state)).rejects.toThrow(
      'Persistence failed',
    );
    expect(s.strategies.recordRun).toHaveBeenCalledWith(
      'strategy',
      expect.objectContaining({
        contentGenerated: 0,
        creditsUsed: GENERATE_CONTENT_TEXT_CREDITS,
        status: AgentStrategyRunStatus.FAILED,
      }),
      'organization',
    );
  });
  it.each([{ format: 'carousel' }, { platform: 'unsupported' }])(
    'holds unsupported work without paid dispatch (%j)',
    async (change) => {
      const s = setup();
      s.autopilot.executeQueuedRun.mockImplementation(
        async ({ draftGenerator }) => draftGenerator({ ...s.input, ...change }),
      );
      await expect(s.service.tryExecute(state)).rejects.toThrow();
      expect(s.media.quote).not.toHaveBeenCalled();
      expect(s.text.generateContent).not.toHaveBeenCalled();
      expect(s.posts.create).not.toHaveBeenCalled();
    },
  );
  it('prices and generates a video in the style the owner picked', async () => {
    const s = setup();
    s.media.quote.mockResolvedValue({
      isAvailable: true,
      brandId: 'brand',
      constraint: { model: 'video-model' },
      credits: 4,
      kind: 'video',
      modelKey: 'video-model',
    });
    s.autopilot.executeQueuedRun.mockImplementation(
      async ({ draftGenerator }) => {
        await draftGenerator({
          ...s.input,
          format: 'video',
          strategy: { ...s.input.strategy, videoPreset: 'ugc' },
        });
        return { summary: 'Replenished' };
      },
    );
    await s.service.tryExecute(state);
    const direction = AGENT_VIDEO_PRESET_DIRECTIONS.ugc;
    expect(s.media.quote.mock.calls[0]?.[2]).toContain(direction);
    expect(s.media.generate.mock.calls[0]?.[1]).toContain(direction);
  });
  it('dispatches an image opportunity within budget and adopts an image draft', async () => {
    const s = setup();
    let generated: Awaited<ReturnType<CadenceDraftGenerator>> | undefined;
    s.autopilot.executeQueuedRun.mockImplementation(
      async ({ draftGenerator }) => {
        generated = await draftGenerator({ ...s.input, format: 'image' });
        return { summary: 'Replenished' };
      },
    );
    expect((await s.service.tryExecute(state))?.creditsUsed).toBe(
      GENERATE_CONTENT_TEXT_CREDITS + 4,
    );
    expect(s.media.quote).toHaveBeenCalledWith(
      'image',
      'twitter',
      expect.stringContaining('Topic'),
      { brandId: 'brand', organizationId: 'organization', userId: 'user' },
      s.input.creditBudget - GENERATE_CONTENT_TEXT_CREDITS,
    );
    expect(s.text.generateContent).toHaveBeenCalledWith(
      expect.any(Object),
      expect.objectContaining({ creditBudget: 10 - 4 }),
    );
    expect(s.media.generate).toHaveBeenCalledWith(
      expect.objectContaining({ credits: 4, modelKey: 'image-model' }),
      expect.stringContaining('Useful content'),
      expect.objectContaining({
        organizationId: 'organization',
        runId: state.executionId,
        sourceActionId: 'opportunity:image',
        strategyId: 'strategy',
        userId: 'user',
      }),
    );
    expect(s.posts.patchOneWhere).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'draft', organizationId: 'organization' }),
      expect.objectContaining({
        category: PostCategory.IMAGE,
        targetAttachments: ['https://cdn.example/image.png'],
        ingredientLinks: expect.objectContaining({
          createMany: {
            data: [
              {
                ingredientId: 'image',
                position: 0,
              },
            ],
            skipDuplicates: true,
          },
        }),
      }),
      [],
    );
    expect(generated?.draft).toBeDefined();
    expect(generated?.creditsUsed).toBe(GENERATE_CONTENT_TEXT_CREDITS + 4);
    // The image gate evaluates the asset itself, not caption analytics.
    expect(generated?.evaluateQuality).toBeUndefined();
    expect(s.strategies.recordRun).toHaveBeenCalledWith(
      'strategy',
      expect.objectContaining({
        contentGenerated: 1,
        creditsUsed: GENERATE_CONTENT_TEXT_CREDITS + 4,
      }),
      'organization',
    );
  });
  it('still makes media that costs more than its share when the run can afford it', async () => {
    const s = setup();
    let generated: Awaited<ReturnType<CadenceDraftGenerator>> | undefined;
    s.autopilot.executeQueuedRun.mockImplementation(
      async ({ draftGenerator }) => {
        generated = await draftGenerator({
          ...s.input,
          creditShare: GENERATE_CONTENT_TEXT_CREDITS + 1,
          format: 'image',
        });
        return { summary: 'Replenished' };
      },
    );
    await s.service.tryExecute(state);
    expect(s.media.quote.mock.calls[0].at(-1)).toBe(1);
    expect(generated).toMatchObject({
      creditsUsed: GENERATE_CONTENT_TEXT_CREDITS + 4,
    });
  });
  it('holds an over-budget media opportunity with its quote before any spend', async () => {
    const s = setup();
    s.media.quote.mockResolvedValue({
      isAvailable: true,
      brandId: 'brand',
      constraint: {},
      credits: 30,
      kind: 'video',
      modelKey: 'video-model',
    });
    let generated: Awaited<ReturnType<CadenceDraftGenerator>> | undefined;
    s.autopilot.executeQueuedRun.mockImplementation(
      async ({ draftGenerator }) => {
        generated = await draftGenerator({ ...s.input, format: 'video' });
        return { summary: 'Held' };
      },
    );
    const result = await s.service.tryExecute(state);
    expect(result).toMatchObject({ creditsUsed: 0, summary: 'Held' });
    expect(generated).toEqual({
      creditsUsed: 0,
      heldReason: expect.stringContaining('cheapest video quote of 30 credits'),
    });
    expect(s.media.quote).toHaveBeenCalledWith(
      'video',
      'twitter',
      expect.any(String),
      expect.any(Object),
      s.input.creditBudget - GENERATE_CONTENT_TEXT_CREDITS,
    );
    expect(s.text.generateContent).not.toHaveBeenCalled();
    expect(s.media.generate).not.toHaveBeenCalled();
  });
  it('holds media without an authoritative quote and never dispatches', async () => {
    const s = setup();
    s.media.quote.mockResolvedValue({
      isAvailable: false,
      reason: 'No authoritative image quote is available.',
    });
    let generated: Awaited<ReturnType<CadenceDraftGenerator>> | undefined;
    s.autopilot.executeQueuedRun.mockImplementation(
      async ({ draftGenerator }) => {
        generated = await draftGenerator({ ...s.input, format: 'image' });
        return { summary: 'Held' };
      },
    );
    const result = await s.service.tryExecute(state);
    expect(result).toMatchObject({ creditsUsed: 0, summary: 'Held' });
    expect(generated).toEqual({
      creditsUsed: 0,
      heldReason: 'No authoritative image quote is available.',
    });
    expect(s.text.generateContent).not.toHaveBeenCalled();
  });
  it('holds unbranded media without quoting', async () => {
    const s = setup();
    s.strategies.findOneById.mockResolvedValue({
      ...s.strategy,
      brandId: null,
    });
    let generated: Awaited<ReturnType<CadenceDraftGenerator>> | undefined;
    s.autopilot.executeQueuedRun.mockImplementation(
      async ({ draftGenerator }) => {
        generated = await draftGenerator({ ...s.input, format: 'image' });
        return { summary: 'Held' };
      },
    );
    const result = await s.service.tryExecute({
      ...state,
      request: { ...state.request, brandId: undefined },
    });
    expect(result).toMatchObject({ creditsUsed: 0, summary: 'Held' });
    expect(generated?.heldReason).toContain('requires a brand');
    expect(s.media.quote).not.toHaveBeenCalled();
  });
  it('rejects the paid caption draft and holds when media generation fails', async () => {
    const s = setup();
    s.media.generate.mockResolvedValue({
      isGenerated: false,
      reason: 'The image generation did not complete (timeout).',
    });
    let generated: Awaited<ReturnType<CadenceDraftGenerator>> | undefined;
    s.autopilot.executeQueuedRun.mockImplementation(
      async ({ draftGenerator }) => {
        generated = await draftGenerator({ ...s.input, format: 'image' });
        return { summary: 'Held' };
      },
    );
    expect((await s.service.tryExecute(state))?.creditsUsed).toBe(
      GENERATE_CONTENT_TEXT_CREDITS,
    );
    expect(generated?.draft).toBeUndefined();
    expect(generated?.heldReason).toContain('did not complete');
    expect(s.posts.patchOneWhere).toHaveBeenCalledWith(
      expect.any(Object),
      expect.objectContaining({
        category: PostCategory.TEXT,
        reviewDecision: PersistedReviewDecision.REJECTED,
        reviewFeedback: 'The image generation did not complete (timeout).',
      }),
      [],
    );
  });
  it('does not dispatch below the authoritative text cost', async () => {
    const s = setup();
    s.autopilot.executeQueuedRun.mockImplementation(
      async ({ draftGenerator }) => {
        await draftGenerator({
          ...s.input,
          creditBudget: GENERATE_CONTENT_TEXT_CREDITS - 1,
        });
        return { summary: 'Held' };
      },
    );
    const result = await s.service.tryExecute(state);
    expect(result).toMatchObject({ summary: 'Held' });
    expect(s.text.generateContent).not.toHaveBeenCalled();
  });
  it('preserves legacy turns and prevents foreign-scope or recorded execution dispatch', async () => {
    const s = setup();
    s.strategies.findOneById.mockResolvedValueOnce({
      ...s.strategy,
      publishingCeilingPerWeek: undefined,
      readyDraftReserve: undefined,
    });
    expect(await s.service.tryExecute(state)).toBeNull();
    s.strategies.findOneById.mockResolvedValueOnce({
      ...s.strategy,
      brandId: 'other-brand',
    });
    await expect(s.service.tryExecute(state)).rejects.toThrow('authorized');
    s.strategies.findOneById.mockResolvedValueOnce({
      ...s.strategy,
      runHistory: [{ executionId: state.executionId }],
    });
    await s.service.tryExecute(state);
    expect(s.autopilot.executeQueuedRun).not.toHaveBeenCalled();
  });
  it('preserves unbranded legacy turns without admitting a branded scope mismatch', async () => {
    const s = setup();
    s.strategies.findOneById.mockResolvedValueOnce({
      ...s.strategy,
      brandId: null,
      publishingCeilingPerWeek: undefined,
      readyDraftReserve: undefined,
    });
    const unbranded = {
      ...state,
      request: { ...state.request, brandId: undefined },
    };
    expect(await s.service.tryExecute(unbranded)).toBeNull();
    await expect(s.service.tryExecute(unbranded)).rejects.toThrow('authorized');
    expect(s.autopilot.executeQueuedRun).not.toHaveBeenCalled();
    expect(s.text.generateContent).not.toHaveBeenCalled();
  });
});
