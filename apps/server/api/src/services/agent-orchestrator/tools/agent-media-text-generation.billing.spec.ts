import { AgentMediaTextGenerationService } from '@api/services/agent-orchestrator/tools/agent-media-text-generation.service';
import type { ToolExecutionContext } from '@api/services/agent-orchestrator/tools/agent-tool-executor.service';
import { AgentWritingModelService } from '@api/services/agent-orchestrator/tools/agent-writing-model.service';
import { testConversationModelChoice } from '@api/services/router/conversation-model-choice.fixture';
import { testTextTaskModel } from '@api/services/text-task-model/text-task-model.fixture';
import { describe, expect, it, vi } from 'vitest';

/** A headless MCP call: no thread brand, so brand comes from params or the member. */
const headless = {
  organizationId: 'org-1',
  userId: 'user-1',
} as ToolExecutionContext;

function createService(
  options: {
    hasCredits?: boolean;
    picks?: Parameters<typeof testConversationModelChoice>[0];
  } = {},
) {
  const brandedContentActions = {
    generateSocial: vi.fn().mockResolvedValue({
      hasNewDispatch: true,
      kind: 'completed',
      result: {
        maxCharacters: 5000,
        platform: 'linkedin',
        posts: ['LinkedIn post'],
        postId: 'post-1',
        receiptId: 'receipt-1',
        receiptState: 'ready',
      },
    }),
  };
  const generationGateway = {
    generateArticle: vi.fn().mockResolvedValue({
      data: { attributes: { content: 'Body', label: 'Title' }, id: 'art-1' },
    }),
  };
  const brandsService = {
    findOne: vi.fn(async (query: { id?: string }) =>
      query.id === 'brand-1' ? { id: 'brand-1' } : null,
    ),
  };
  const membersService = { findOne: vi.fn().mockResolvedValue(null) };
  const credits = {
    checkOrganizationCreditsAvailable: vi
      .fn()
      .mockResolvedValue(options.hasCredits ?? true),
    deductCreditsFromOrganization: vi.fn().mockResolvedValue(undefined),
  };
  const brandedTextActions = {
    draftReplyVariants: vi.fn().mockResolvedValue({
      hasNewDispatch: true,
      kind: 'completed',
      result: {
        hasBrandVoice: true,
        isReplayed: false,
        maxCharacters: 280,
        platform: 'twitter',
        tone: 'agree',
        variants: ['One', 'Two'],
      },
    }),
    run: vi.fn().mockResolvedValue({
      hasNewDispatch: true,
      kind: 'completed',
      result: {
        hasBrandVoice: true,
        isReplayed: false,
        maxCharacters: 280,
        mode: 'rewrite',
        platform: 'twitter',
        receiptId: 'receipt-1',
        text: 'Rewritten',
      },
    }),
  };
  const contentContext = {
    getSocialGenerationContext: vi
      .fn()
      .mockResolvedValue(['Pattern formula', 'Historical winners']),
  };
  const knowledgeSelection = {
    resolveBrandedSourceIds: vi
      .fn()
      .mockImplementation(
        async (
          _org: string,
          _brand: string,
          selection: { sourceIds?: string[] } | undefined,
        ) => selection?.sourceIds,
      ),
  };
  const scriptGeneration = {
    generate: vi.fn().mockResolvedValue({ content: 'HOOK: ...\nBEAT 1: ...' }),
  };
  const textReceipt = {
    build: vi.fn(async (request: { model: string | null }) => ({
      model: request.model,
      reasonCode: 'no_brand_rules',
      status: 'none',
    })),
  };
  const turboRunService = {
    createManualReviewTurboRun: vi
      .fn()
      .mockResolvedValue({ id: 'review-run-1' }),
  };
  const logger = { warn: vi.fn() };
  const service = new AgentMediaTextGenerationService(
    {} as never,
    brandedContentActions as never,
    {} as never,
    generationGateway as never,
    brandsService as never,
    membersService as never,
    credits as never,
    brandedTextActions as never,
    contentContext as never,
    knowledgeSelection as never,
    scriptGeneration as never,
    textReceipt as never,
    new AgentWritingModelService(
      testConversationModelChoice(options.picks),
      testTextTaskModel(),
    ),
    turboRunService as never,
    logger as never,
  );
  return {
    scriptGeneration,
    brandedContentActions,
    brandedTextActions,
    credits,
    generationGateway,
    contentContext,
    knowledgeSelection,
    logger,
    service,
    turboRunService,
  };
}

describe('AgentMediaTextGenerationService billing and brand scope', () => {
  it('writes a script against the harness brief and charges once', async () => {
    const { brandedContentActions, credits, scriptGeneration, service } =
      createService();

    const result = await service.generateContent(
      {
        brandId: 'brand-1',
        durationSeconds: 30.4,
        platform: 'tiktok',
        topic: 'Launch day',
        type: 'script',
      },
      headless,
    );

    expect(scriptGeneration.generate).toHaveBeenCalledWith(
      expect.objectContaining({
        brandId: 'brand-1',
        durationSeconds: 30,
        organizationId: 'org-1',
        platform: 'tiktok',
        topic: 'Launch day',
        userId: 'user-1',
      }),
    );
    expect(brandedContentActions.generateSocial).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      data: {
        content: 'HOOK: ...\nBEAT 1: ...',
        receipt: { reasonCode: 'no_brand_rules', status: 'none' },
        type: 'script',
      },
      isBillingDelegated: true,
      success: true,
    });
    expect(credits.deductCreditsFromOrganization).toHaveBeenCalledTimes(1);
  });

  it('does not charge when the script has no usable brand context', async () => {
    const { credits, scriptGeneration, service } = createService();
    scriptGeneration.generate.mockRejectedValueOnce(
      new Error('Brand context is unavailable for this script. Please retry.'),
    );

    await expect(
      service.generateContent(
        { brandId: 'brand-1', topic: 'Launch day', type: 'script' },
        headless,
      ),
    ).rejects.toThrow('Brand context is unavailable');
    expect(credits.deductCreditsFromOrganization).not.toHaveBeenCalled();
  });

  it.each(['post', 'thread'])(
    'keeps every generated variant in the %s preview action',
    async (type) => {
      const { service, brandedContentActions } = createService();
      const posts = ['First draft', 'Second draft', 'Third draft'];
      brandedContentActions.generateSocial.mockResolvedValueOnce({
        hasNewDispatch: true,
        kind: 'completed',
        result: {
          maxCharacters: 280,
          platform: 'twitter',
          posts,
          postId: 'post-1',
          receiptId: 'receipt-1',
          receiptState: 'ready',
        },
      });
      const result = await service.generateContent(
        {
          brandId: 'brand-1',
          platform: 'twitter',
          topic: 'Launch',
          type,
          variationsCount: 3,
        },
        headless,
      );
      expect(result.nextActions).toEqual([
        expect.objectContaining({
          contentFormat: type === 'thread' ? 'thread' : 'social_post',
          textContent: posts[0],
          tweets: posts,
        }),
      ]);
      expect(brandedContentActions.generateSocial).toHaveBeenCalledOnce();
      expect(brandedContentActions.generateSocial).toHaveBeenCalledWith(
        expect.objectContaining({ variants: 3, isThread: type === 'thread' }),
      );
    },
  );

  it('keeps a single social draft in the same preview payload', async () => {
    const { service } = createService();
    const result = await service.generateContent(
      {
        brandId: 'brand-1',
        platform: 'linkedin',
        topic: 'Launch',
        type: 'post',
      },
      headless,
    );
    expect(result.nextActions).toEqual([
      expect.objectContaining({
        textContent: 'LinkedIn post',
        tweets: ['LinkedIn post'],
      }),
    ]);
  });

  it('charges social generation once and marks it billing-delegated', async () => {
    const { credits, service } = createService();

    const result = await service.generateContent(
      {
        brandId: 'brand-1',
        platform: 'linkedin',
        topic: 'Launch',
        type: 'post',
      },
      headless,
    );

    expect(result).toMatchObject({
      creditsUsed: 2,
      isBillingDelegated: true,
      data: { postId: 'post-1' },
      success: true,
    });
    expect(credits.deductCreditsFromOrganization).toHaveBeenCalledOnce();
    expect(credits.deductCreditsFromOrganization).toHaveBeenCalledWith(
      'org-1',
      'user-1',
      2,
      expect.stringContaining('generate_content'),
      expect.anything(),
      { brandId: 'brand-1' },
    );
  });

  it('passes historical pattern and performer observations through the same single branded dispatch', async () => {
    const { service, brandedContentActions, contentContext } = createService();
    await service.generateContent(
      {
        brandId: 'brand-1',
        platform: 'linkedin',
        topic: 'Launch',
        additionalContext: ['User context'],
      },
      headless,
    );
    expect(contentContext.getSocialGenerationContext).toHaveBeenCalledWith(
      'org-1',
      expect.objectContaining({
        brandId: 'brand-1',
        platform: 'linkedin',
        topic: 'Launch',
      }),
    );
    expect(brandedContentActions.generateSocial).toHaveBeenCalledOnce();
    expect(brandedContentActions.generateSocial).toHaveBeenCalledWith(
      expect.objectContaining({
        additionalContext: [
          'User context',
          'Pattern formula',
          'Historical winners',
        ],
      }),
    );
  });
  it('grounds purpose selections with filtered source IDs and excludes unfiltered spaces', async () => {
    const { service, brandedContentActions, knowledgeSelection } =
      createService();
    knowledgeSelection.resolveBrandedSourceIds.mockResolvedValueOnce([
      'purpose-source',
    ]);
    await service.generateContent(
      {
        brandId: 'brand-1',
        platform: 'linkedin',
        topic: 'Launch',
        knowledgePurposes: ['RESEARCH'],
      },
      {
        ...headless,
        knowledgeSelection: {
          spaceIds: ['selected-space'],
          purposes: ['RESEARCH'],
        },
      } as never,
    );
    expect(brandedContentActions.generateSocial).toHaveBeenCalledWith(
      expect.objectContaining({
        knowledgeSourceIds: ['purpose-source'],
        knowledgeSpaceIds: [],
      }),
    );
  });
  it('stops an empty purpose selection without dispatch or charge', async () => {
    const { service, brandedContentActions, knowledgeSelection, credits } =
      createService();
    knowledgeSelection.resolveBrandedSourceIds.mockResolvedValueOnce([]);
    const result = await service.generateContent(
      {
        brandId: 'brand-1',
        platform: 'linkedin',
        topic: 'Launch',
        knowledgePurposes: ['RESEARCH'],
      },
      headless,
    );
    expect(result).toMatchObject({
      success: false,
      creditsUsed: 0,
      data: { code: 'knowledge_selection_empty' },
    });
    expect(brandedContentActions.generateSocial).not.toHaveBeenCalled();
    expect(credits.deductCreditsFromOrganization).not.toHaveBeenCalled();
  });

  it('refuses social generation without credits and charges nothing', async () => {
    const { brandedContentActions, credits, service } = createService({
      hasCredits: false,
    });

    const result = await service.generateContent(
      {
        brandId: 'brand-1',
        platform: 'linkedin',
        topic: 'Launch',
        type: 'post',
      },
      headless,
    );

    expect(result).toMatchObject({
      error: 'Not enough credits to generate content.',
      success: false,
    });
    expect(brandedContentActions.generateSocial).not.toHaveBeenCalled();
    expect(credits.deductCreditsFromOrganization).not.toHaveBeenCalled();
  });

  it('charges nothing when the seam stops before a usable draft', async () => {
    const { brandedContentActions, credits, service } = createService();
    brandedContentActions.generateSocial.mockResolvedValue({
      code: 'no_usable_draft',
      kind: 'failed',
      message: 'The model gave no usable draft. Try again.',
      receiptId: 'receipt-2',
    });

    const result = await service.generateContent(
      {
        brandId: 'brand-1',
        platform: 'linkedin',
        topic: 'Launch',
        type: 'post',
      },
      headless,
    );

    expect(result).toMatchObject({
      creditsUsed: 0,
      data: { code: 'no_usable_draft', receiptId: 'receipt-2' },
      success: false,
    });
    expect(credits.deductCreditsFromOrganization).not.toHaveBeenCalled();
  });

  it('charges the known cost when the seam stops after a provider attempt', async () => {
    const { brandedContentActions, credits, service } = createService();
    brandedContentActions.generateSocial.mockResolvedValue({
      code: 'no_usable_draft',
      hasNewDispatch: true,
      kind: 'failed',
      message: 'The model gave no usable draft. Try again.',
      receiptId: 'receipt-2',
    });

    const result = await service.generateContent(
      {
        brandId: 'brand-1',
        platform: 'linkedin',
        topic: 'Launch',
        type: 'post',
      },
      headless,
    );

    expect(result).toMatchObject({
      creditsUsed: 2,
      data: { code: 'no_usable_draft', receiptId: 'receipt-2' },
      isBillingDelegated: true,
      success: false,
    });
    expect(credits.deductCreditsFromOrganization).toHaveBeenCalledOnce();
  });

  it('does not charge a generation that reached no new provider call', async () => {
    const { brandedContentActions, credits, service } = createService();
    brandedContentActions.generateSocial.mockResolvedValue({
      hasNewDispatch: false,
      kind: 'completed',
      result: {
        maxCharacters: 5000,
        platform: 'linkedin',
        posts: ['LinkedIn post'],
        postId: 'post-1',
        receiptId: 'receipt-1',
        receiptState: 'ready',
      },
    });

    const result = await service.generateContent(
      {
        brandId: 'brand-1',
        platform: 'linkedin',
        topic: 'Launch',
        type: 'post',
      },
      headless,
    );

    expect(result).toMatchObject({ creditsUsed: 0, success: true });
    expect(credits.deductCreditsFromOrganization).not.toHaveBeenCalled();
  });

  it('generates a headless article under the explicit brand', async () => {
    const { generationGateway, service } = createService();

    await service.generateContent(
      { brandId: 'brand-1', topic: 'Guide', type: 'article' },
      headless,
    );

    expect(generationGateway.generateArticle).toHaveBeenCalledWith(
      expect.objectContaining({
        principal: expect.objectContaining({ brandId: 'brand-1' }),
      }),
    );
  });

  describe('the writing model picked in the conversation', () => {
    const inThread = { ...headless, threadId: 'thread-1' };
    const picks = { article: 'picked/article', post: 'picked/post' };

    it('writes articles with it, unless the run names a model', async () => {
      const { generationGateway, service } = createService({ picks });
      const article = { brandId: 'brand-1', topic: 'Launch', type: 'article' };
      await service.generateContent(article, inThread);
      await service.generateContent(article, {
        ...inThread,
        generationModelOverride: 'run/model',
      });
      await service.generateContent(article, headless);
      const models = generationGateway.generateArticle.mock.calls.map(
        (call) => JSON.stringify(call).match(/picked\/article|run\/model/)?.[0],
      );
      expect(models).toEqual(['picked/article', 'run/model', undefined]);
    });

    it('writes posts, replies and rewrites with the post model', async () => {
      const { brandedContentActions, brandedTextActions, service } =
        createService({ picks });
      const requestKey = '6f1c1b1e-1a0b-4e0f-9a3e-0c3d2f4b5a6c';
      await service.generateContent(
        { brandId: 'brand-1', platform: 'linkedin', topic: 'x', type: 'post' },
        inThread,
      );
      await service.generateReplyVariants(
        {
          brandId: 'brand-1',
          platform: 'twitter',
          postContent: 'We launched.',
          requestKey,
          tone: 'agree',
        },
        inThread,
      );
      await service.refineText(
        {
          brandId: 'brand-1',
          mode: 'rewrite',
          platform: 'twitter',
          requestKey,
          text: 'Draft to rewrite',
        },
        inThread,
      );
      const picked = { pickedModel: 'picked/post' };
      expect(
        JSON.stringify(brandedContentActions.generateSocial.mock.calls[0]),
      ).toContain('"pickedModel":"picked/post"');
      expect(
        brandedTextActions.draftReplyVariants.mock.calls[0]?.[0],
      ).toMatchObject(picked);
      expect(brandedTextActions.run.mock.calls[0]?.[0]).toMatchObject(picked);
    });
  });

  it('rejects a headless article when no brand resolves', async () => {
    const { generationGateway, service } = createService();

    const result = await service.generateContent(
      { topic: 'Guide', type: 'article' },
      headless,
    );

    expect(result).toMatchObject({
      error: 'A brand is required to generate an article.',
      success: false,
    });
    expect(generationGateway.generateArticle).not.toHaveBeenCalled();
  });

  describe('refineText', () => {
    const params = {
      brandId: 'brand-1',
      mode: 'rewrite',
      platform: 'twitter',
      requestKey: '6f1c1b1e-1a0b-4e0f-9a3e-0c3d2f4b5a6c',
      text: 'Draft to rewrite',
    };

    it('runs the branded text action once and charges the new dispatch', async () => {
      const { brandedTextActions, credits, service } = createService();

      const result = await service.refineText(params, headless);

      expect(result).toMatchObject({
        creditsUsed: 2,
        data: { hasBrandVoice: true, text: 'Rewritten' },
        isBillingDelegated: true,
        success: true,
      });
      expect(brandedTextActions.run).toHaveBeenCalledExactlyOnceWith({
        actor: { organizationId: 'org-1', userId: 'user-1' },
        brandId: 'brand-1',
        defaultsUserId: 'user-1',
        mode: 'rewrite',
        platform: 'twitter',
        requestKey: params.requestKey,
        text: 'Draft to rewrite',
      });
      expect(credits.deductCreditsFromOrganization).toHaveBeenCalledOnce();
      expect(credits.deductCreditsFromOrganization).toHaveBeenCalledWith(
        'org-1',
        'user-1',
        2,
        expect.stringContaining('refine_text'),
        expect.anything(),
        { brandId: 'brand-1' },
      );
    });

    it('answers a replay from the receipt without charging', async () => {
      const { brandedTextActions, credits, service } = createService();
      brandedTextActions.run.mockResolvedValue({
        hasNewDispatch: false,
        kind: 'completed',
        result: { isReplayed: true, text: 'Rewritten' },
      });

      const result = await service.refineText(params, headless);

      expect(result).toMatchObject({ creditsUsed: 0, success: true });
      expect(credits.deductCreditsFromOrganization).not.toHaveBeenCalled();
    });

    it('refuses without credits before any provider work', async () => {
      const { brandedTextActions, credits, service } = createService({
        hasCredits: false,
      });

      const result = await service.refineText(params, headless);

      expect(result).toMatchObject({
        data: { code: 'insufficient_credits' },
        error: 'Not enough credits to generate content.',
        success: false,
      });
      expect(brandedTextActions.run).not.toHaveBeenCalled();
      expect(credits.deductCreditsFromOrganization).not.toHaveBeenCalled();
    });

    it('reports a stopped action without charging and keeps its code', async () => {
      const { brandedTextActions, credits, service } = createService();
      brandedTextActions.run.mockResolvedValue({
        code: 'limit_exceeded',
        kind: 'failed',
        message: 'The result did not fit.',
        receiptId: 'receipt-2',
      });

      const result = await service.refineText(params, headless);

      expect(result).toEqual({
        creditsUsed: 0,
        data: { code: 'limit_exceeded', receiptId: 'receipt-2' },
        error: 'The result did not fit.',
        success: false,
      });
      expect(credits.deductCreditsFromOrganization).not.toHaveBeenCalled();
    });

    it('charges the known cost of an action stopped after a provider attempt', async () => {
      const { brandedTextActions, credits, service } = createService();
      brandedTextActions.run.mockResolvedValue({
        code: 'limit_exceeded',
        hasNewDispatch: true,
        kind: 'failed',
        message: 'The result did not fit.',
        receiptId: 'receipt-2',
      });

      const result = await service.refineText(params, headless);

      expect(result).toMatchObject({
        creditsUsed: 2,
        data: { code: 'limit_exceeded', receiptId: 'receipt-2' },
        isBillingDelegated: true,
        success: false,
      });
      expect(credits.deductCreditsFromOrganization).toHaveBeenCalledOnce();
    });

    it('keeps the seam reason of a blocked action beside its receipt', async () => {
      const { brandedTextActions, service } = createService();
      brandedTextActions.run.mockResolvedValue({
        code: 'blocked',
        kind: 'failed',
        message: 'Your brand voice could not be applied (no_draft_revision).',
        reasonCode: 'no_draft_revision',
        receiptId: 'receipt-3',
      });

      expect(await service.refineText(params, headless)).toEqual({
        creditsUsed: 0,
        data: {
          code: 'blocked',
          reasonCode: 'no_draft_revision',
          receiptId: 'receipt-3',
        },
        error: 'Your brand voice could not be applied (no_draft_revision).',
        success: false,
      });
    });

    it.each([
      ['an unknown mode', { mode: 'summarize' }, 'mode'],
      ['a missing request key', { requestKey: undefined }, 'requestKey'],
      ['a blank draft', { text: '   ' }, 'text'],
    ])('rejects %s', async (_label, patch, field) => {
      const { brandedTextActions, service } = createService();

      const result = await service.refineText(
        { ...params, ...patch },
        headless,
      );

      expect(result.success).toBe(false);
      expect(result.error).toContain(field);
      expect(brandedTextActions.run).not.toHaveBeenCalled();
    });

    it('requires a brand', async () => {
      const { brandedTextActions, service } = createService();

      const result = await service.refineText(
        { ...params, brandId: undefined },
        headless,
      );

      expect(result).toMatchObject({
        error: 'A brand is required to edit text.',
        success: false,
      });
      expect(brandedTextActions.run).not.toHaveBeenCalled();
    });
  });

  describe('generateReplyVariants', () => {
    const params = {
      brandId: 'brand-1',
      platform: 'twitter',
      postAuthor: '@ada',
      postContent: 'We just launched.',
      requestKey: '6f1c1b1e-1a0b-4e0f-9a3e-0c3d2f4b5a6c',
      tone: 'agree',
    };

    it('drafts the replies once with the post, author and tone and charges one flat draft', async () => {
      const { brandedTextActions, credits, service } = createService();

      const result = await service.generateReplyVariants(params, headless);

      expect(result).toMatchObject({
        creditsUsed: 2,
        data: { variants: ['One', 'Two'] },
        isBillingDelegated: true,
        success: true,
      });
      expect(
        brandedTextActions.draftReplyVariants,
      ).toHaveBeenCalledExactlyOnceWith({
        actor: { organizationId: 'org-1', userId: 'user-1' },
        brandId: 'brand-1',
        defaultsUserId: 'user-1',
        platform: 'twitter',
        postAuthor: '@ada',
        postContent: 'We just launched.',
        requestKey: params.requestKey,
        tone: 'agree',
        variants: 3,
      });
      expect(credits.deductCreditsFromOrganization).toHaveBeenCalledOnce();
      expect(credits.deductCreditsFromOrganization).toHaveBeenCalledWith(
        'org-1',
        'user-1',
        2,
        expect.stringContaining('generate_reply_variants'),
        expect.anything(),
        { brandId: 'brand-1' },
      );
    });

    it('does not charge a replay of the same request key', async () => {
      const { brandedTextActions, credits, service } = createService();
      brandedTextActions.draftReplyVariants.mockResolvedValue({
        hasNewDispatch: false,
        kind: 'completed',
        result: { isReplayed: true, variants: ['One'] },
      });

      expect(
        await service.generateReplyVariants(params, headless),
      ).toMatchObject({ creditsUsed: 0, success: true });
      expect(credits.deductCreditsFromOrganization).not.toHaveBeenCalled();
    });

    it('refuses without credits before any model work', async () => {
      const { brandedTextActions, service } = createService({
        hasCredits: false,
      });

      expect(
        await service.generateReplyVariants(params, headless),
      ).toMatchObject({
        data: { code: 'insufficient_credits' },
        error: 'Not enough credits to generate content.',
        success: false,
      });
      expect(brandedTextActions.draftReplyVariants).not.toHaveBeenCalled();
    });

    it('reports a failed draft without charging', async () => {
      const { brandedTextActions, credits, service } = createService();
      brandedTextActions.draftReplyVariants.mockResolvedValue({
        code: 'no_usable_reply',
        kind: 'failed',
        message: 'The model gave no usable reply. Try again.',
      });

      expect(await service.generateReplyVariants(params, headless)).toEqual({
        creditsUsed: 0,
        data: { code: 'no_usable_reply' },
        error: 'The model gave no usable reply. Try again.',
        success: false,
      });
      expect(credits.deductCreditsFromOrganization).not.toHaveBeenCalled();
    });

    it('charges the known cost of a draft stopped after a provider attempt', async () => {
      const { brandedTextActions, credits, service } = createService();
      brandedTextActions.draftReplyVariants.mockResolvedValue({
        code: 'no_usable_reply',
        hasNewDispatch: true,
        kind: 'failed',
        message: 'The model gave no usable reply. Try again.',
      });

      const result = await service.generateReplyVariants(params, headless);

      expect(result).toMatchObject({
        creditsUsed: 2,
        isBillingDelegated: true,
        success: false,
      });
      expect(credits.deductCreditsFromOrganization).toHaveBeenCalledOnce();
    });

    it.each([
      ['an unknown tone', { tone: 'friendly' }, 'tone'],
      ['too many variants', { variants: 9 }, 'variants'],
      ['an empty post', { postContent: '' }, 'postContent'],
    ])('rejects %s', async (_label, patch, field) => {
      const { brandedTextActions, service } = createService();

      const result = await service.generateReplyVariants(
        { ...params, ...patch },
        headless,
      );

      expect(result.success).toBe(false);
      expect(result.error).toContain(field);
      expect(brandedTextActions.draftReplyVariants).not.toHaveBeenCalled();
    });

    it('requires a brand', async () => {
      const { service } = createService();

      expect(
        await service.generateReplyVariants(
          { ...params, brandId: undefined },
          headless,
        ),
      ).toMatchObject({
        error: 'A brand is required to write replies.',
        success: false,
      });
    });
  });

  describe('Publishing > Approvals handoff (#13151)', () => {
    it('hands off MCP/scheduled generate_content social drafts to Publishing > Approvals', async () => {
      const { service, turboRunService } = createService();

      const result = await service.generateContent(
        {
          brandId: 'brand-1',
          platform: 'linkedin',
          topic: 'Launch announcement',
          type: 'post',
        },
        headless,
      );

      expect(result.success).toBe(true);
      expect(result.data).toMatchObject({
        postId: 'post-1',
        reviewTurboRunId: 'review-run-1',
      });
      expect(turboRunService.createManualReviewTurboRun).toHaveBeenCalledWith(
        {
          brandId: 'brand-1',
          items: [
            expect.objectContaining({
              caption: 'LinkedIn post',
              format: 'post',
              platform: 'linkedin',
              postId: 'post-1',
              prompt: 'Launch announcement',
            }),
          ],
        },
        'user-1',
        'org-1',
        'generate-content-review:receipt-1',
      );
    });

    it('skips direct handoff for autopilot cadence calls that own their own approval pipeline', async () => {
      const { service, turboRunService } = createService();

      const result = await service.generateContent(
        {
          brandId: 'brand-1',
          platform: 'linkedin',
          topic: 'Cadence draft',
          type: 'post',
        },
        {
          ...headless,
          sourceActionId: 'opp-1',
          strategyId: 'strategy-1',
        },
      );

      expect(result.success).toBe(true);
      expect(turboRunService.createManualReviewTurboRun).not.toHaveBeenCalled();
    });
  });
});
