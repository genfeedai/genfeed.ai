import { LlmStructuredOutputError } from '@api/services/integrations/llm/llm-structured-output.error';
import { TwitterResponseMapper } from '@api/services/integrations/twitter/services/twitter-response.mapper';
import { TwitterPipelineService } from '@api/services/twitter-pipeline/twitter-pipeline.service';
import { TWITTER_PIPELINE_ACTION_IDS } from '@api/services/twitter-pipeline/twitter-pipeline-workflow-definition';
import { getActionDefinition } from '@genfeedai/actions';
import { compileActionContract } from '@genfeedai/workflows/engine';
import { EncryptionUtil } from '@libs/utils/encryption/encryption.util';

describe('TwitterPipelineService workflow boundary', () => {
  const runner = {
    registerAction: vi.fn(),
    runWorkflow: vi.fn(),
  };
  const harness = {
    formatBriefWithinBudget: vi.fn(),
    resolveTextBrief: vi.fn(),
  };
  const caller = {
    apiKeyId: 'key-1',
    isApiKey: true,
    scopes: ['posts:draft'],
    userId: 'user-1',
  };
  const voiceConfig = {
    description: 'Technical',
    handle: '@brand',
    searchQuery: 'AI',
  };
  const service = new TwitterPipelineService(
    { error: vi.fn(), log: vi.fn() } as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    runner as never,
    harness as never,
  );

  beforeEach(() => vi.clearAllMocks());

  it('registers every reusable pipeline action', () => {
    service.onModuleInit();

    expect(runner.registerAction).toHaveBeenCalledTimes(
      Object.keys(TWITTER_PIPELINE_ACTION_IDS).length,
    );
  });

  it('routes search through the search workflow', async () => {
    runner.runWorkflow.mockResolvedValueOnce({ result: [] });

    await service.search('org-1', 'brand-1', 'AI', { maxResults: 25 });

    expect(runner.runWorkflow).toHaveBeenCalledWith(
      expect.objectContaining({
        canonicalId: 'twitter.pipeline.search',
        inputValues: {
          request: {
            brandId: 'brand-1',
            maxResults: 25,
            organizationId: 'org-1',
            query: 'AI',
          },
        },
      }),
    );
  });

  it('routes generation through the multi-node draft workflow', async () => {
    runner.runWorkflow.mockResolvedValueOnce({ result: [] });

    await service.draft('org-1', [], voiceConfig, undefined, caller);

    expect(harness.resolveTextBrief).not.toHaveBeenCalled();
    expect(runner.runWorkflow).toHaveBeenCalledWith(
      expect.objectContaining({
        canonicalId: 'twitter.pipeline.draft',
        inputValues: {
          request: { organizationId: 'org-1', searchResults: [], voiceConfig },
        },
        organizationId: 'org-1',
      }),
    );
  });

  it('resolves the brand brief for the caller, not the workflow owner', async () => {
    harness.resolveTextBrief.mockResolvedValueOnce({ id: 'brief' });
    harness.formatBriefWithinBudget.mockReturnValueOnce(
      'BRAND BRIEF: dry, concrete.',
    );
    runner.runWorkflow.mockResolvedValueOnce({ result: [] });

    await service.draft('org-1', [], voiceConfig, 'brand-1', caller);

    expect(harness.resolveTextBrief).toHaveBeenCalledWith(
      expect.objectContaining({
        apiKeyId: 'key-1',
        brandId: 'brand-1',
        isApiKey: true,
        organizationId: 'org-1',
        platform: 'twitter',
        scopes: ['posts:draft'],
        userId: 'user-1',
      }),
    );
    expect(runner.runWorkflow).toHaveBeenCalledWith(
      expect.objectContaining({
        inputValues: {
          request: expect.objectContaining({
            brandBrief: 'BRAND BRIEF: dry, concrete.',
            brandId: 'brand-1',
          }),
        },
      }),
    );
  });

  it('drafts from the default packs and marks every suggestion when the brand rules could not be read', async () => {
    harness.resolveTextBrief.mockResolvedValueOnce({
      receipts: { brandOs: 'none', fallback: 'default_packs' },
    });
    harness.formatBriefWithinBudget.mockReturnValueOnce('DEFAULT BRIEF');
    runner.runWorkflow.mockResolvedValueOnce({
      result: [{ reason: 'fits', suggestedText: 'Hi', type: 'original' }],
    });

    const drafts = await service.draft(
      'org-1',
      [],
      voiceConfig,
      'brand-1',
      caller,
    );

    expect(runner.runWorkflow).toHaveBeenCalledWith(
      expect.objectContaining({
        inputValues: {
          request: expect.objectContaining({ brandBrief: 'DEFAULT BRIEF' }),
        },
      }),
    );
    expect(drafts).toEqual([
      expect.objectContaining({
        notice: expect.stringContaining("Genfeed's default style"),
        suggestedText: 'Hi',
      }),
    ]);
  });

  it('fails with a retryable 503 before the workflow when the brief is unavailable', async () => {
    harness.resolveTextBrief.mockResolvedValueOnce({ id: 'brief' });
    harness.formatBriefWithinBudget.mockReturnValueOnce('  ');

    await expect(
      service.draft('org-1', [], voiceConfig, 'brand-1', caller),
    ).rejects.toThrow('Brand context is unavailable');
    expect(runner.runWorkflow).not.toHaveBeenCalled();
  });

  it('routes publishing through credential resolution and provider delivery', async () => {
    runner.runWorkflow.mockResolvedValueOnce({
      result: { success: true },
    });

    await service.publish(
      'org-1',
      'brand-1',
      { credentialId: 'credential-1', text: 'Hello', type: 'original' },
      'user-1',
    );

    expect(runner.runWorkflow).toHaveBeenCalledWith(
      expect.objectContaining({
        canonicalId: 'twitter.pipeline.publish',
        inputValues: {
          request: {
            actorUserId: 'user-1',
            brandId: 'brand-1',
            credentialId: 'credential-1',
            organizationId: 'org-1',
            text: 'Hello',
            type: 'original',
          },
        },
      }),
    );
  });
});

describe('TwitterPipelineService publish action', () => {
  it('posts a reply for the member who published it', async () => {
    const postReply = vi.fn().mockResolvedValue({ success: true });
    const actions = new Map<string, (request: unknown) => Promise<unknown>>();
    new TwitterPipelineService(
      { error: vi.fn(), log: vi.fn() } as never,
      {} as never,
      {} as never,
      { postReply } as never,
      {
        resolveBrandAccount: async () => ({
          accessToken: EncryptionUtil.encrypt('token'),
          id: 'credential-1',
        }),
      } as never,
      {
        registerAction: (
          id: string,
          handler: (request: unknown) => Promise<unknown>,
        ) => actions.set(id, handler),
      } as never,
    ).onModuleInit();

    await actions.get(TWITTER_PIPELINE_ACTION_IDS.PUBLISH_SEND)?.({
      input: {
        credential: { credentialId: 'credential-1' },
        request: {
          actorUserId: 'user-1',
          brandId: 'brand-1',
          organizationId: 'org-1',
          targetTweetId: 'tweet-1',
          text: 'Hello',
          type: 'reply',
        },
      },
    });

    expect(postReply.mock.calls[0]?.[3]).toEqual({
      actorUserId: 'user-1',
      brandId: 'brand-1',
      organizationId: 'org-1',
    });
  });
});

describe('TwitterPipelineService draft actions', () => {
  type ActionHandler = (context: {
    input: Record<string, unknown>;
  }) => Promise<unknown>;

  let actions: Map<string, ActionHandler>;
  let llmDispatcherService: { completeStructured: ReturnType<typeof vi.fn> };
  const harness = {
    formatBriefWithinBudget: vi.fn(),
    resolveTextBrief: vi.fn(),
  };

  const searchResults = [
    {
      authorUsername: 'alice',
      id: 'tweet-1',
      likes: 10,
      retweets: 2,
      text: 'Shipping beats planning',
    },
  ];

  beforeEach(() => {
    actions = new Map();
    llmDispatcherService = { completeStructured: vi.fn() };
    const service = new TwitterPipelineService(
      { error: vi.fn(), log: vi.fn() } as never,
      {} as never,
      llmDispatcherService as never,
      {} as never,
      {} as never,
      {
        registerAction: (id: string, handler: ActionHandler) => {
          actions.set(id, handler);
        },
        runWorkflow: vi.fn(),
      } as never,
      harness as never,
    );
    harness.resolveTextBrief.mockResolvedValue({ id: 'brief' });
    harness.formatBriefWithinBudget.mockReturnValue(
      'BRAND BRIEF: dry, concrete.',
    );
    service.onModuleInit();
  });

  const voiceConfig = {
    description: 'Technical',
    handle: '@brand',
    searchQuery: 'AI',
  };
  const buildPrompt = (request: Record<string, unknown>) =>
    actions.get(TWITTER_PIPELINE_ACTION_IDS.DRAFT_BUILD_PROMPT)?.({
      input: { request },
    }) as Promise<{ prompt: string }>;

  it('writes the drafts against the brief the request carries', async () => {
    const built = await buildPrompt({
      brandBrief: 'BRAND BRIEF: dry, concrete.',
      brandId: 'brand-1',
      organizationId: 'org-1',
      searchResults,
      voiceConfig,
    });

    expect(harness.resolveTextBrief).not.toHaveBeenCalled();
    expect(built.prompt).toContain('BRAND BRIEF: dry, concrete.');
  });

  it('adds no brief when no brand is given', async () => {
    const built = await buildPrompt({ searchResults, voiceConfig });

    expect(built.prompt).not.toContain('Brand brief');
  });

  it('lets the model skip tweets it has nothing to add to', async () => {
    const built = await buildPrompt({ searchResults, voiceConfig });

    expect(built.prompt).not.toContain('Generate exactly');
    expect(built.prompt).toContain(
      'Skip a tweet when you have nothing specific to add',
    );
  });

  it('keeps a long original and quote, and drops a reply over 280', async () => {
    const opportunities = (await actions.get(
      TWITTER_PIPELINE_ACTION_IDS.DRAFT_PARSE,
    )?.({
      input: {
        draftContext: { searchResults },
        generation: {
          opportunities: [
            {
              reason: 'Long original',
              suggestedText: 'o'.repeat(900),
              type: 'original',
            },
            {
              reason: 'Long quote',
              suggestedText: 'q'.repeat(281),
              type: 'quote',
            },
            {
              reason: 'Reply too long',
              suggestedText: 'r'.repeat(281),
              type: 'reply',
            },
            {
              reason: 'Fits',
              suggestedText: 'Short and sharp',
              type: 'original',
            },
          ],
        },
      },
    })) as Array<{ suggestedText: string }>;

    expect(opportunities.map((entry) => entry.suggestedText)).toEqual([
      'o'.repeat(900),
      'q'.repeat(281),
      'Short and sharp',
    ]);
  });

  it('asks the dispatcher for the opportunities schema', async () => {
    llmDispatcherService.completeStructured.mockResolvedValue({
      opportunities: [],
    });

    await actions.get(TWITTER_PIPELINE_ACTION_IDS.DRAFT_GENERATE)?.({
      input: { draftContext: { prompt: 'Pick the best replies' } },
    });

    expect(llmDispatcherService.completeStructured).toHaveBeenCalledWith(
      expect.objectContaining({ schemaName: 'twitter_opportunities' }),
    );
  });

  it('stops telling the model to return bare JSON', async () => {
    const built = (await actions.get(
      TWITTER_PIPELINE_ACTION_IDS.DRAFT_BUILD_PROMPT,
    )?.({
      input: {
        request: {
          searchResults,
          voiceConfig: {
            description: 'Technical',
            handle: '@brand',
            searchQuery: 'AI',
          },
        },
      },
    })) as { prompt: string };

    expect(built.prompt).not.toContain('valid JSON');
    expect(built.prompt).not.toContain('no markdown fences');
  });

  it('resolves each opportunity against the real tweets', async () => {
    const opportunities = await actions.get(
      TWITTER_PIPELINE_ACTION_IDS.DRAFT_PARSE,
    )?.({
      input: {
        draftContext: { searchResults },
        generation: {
          opportunities: [
            {
              reason: 'Agrees with the voice',
              suggestedText: 'Ship it',
              tweetIndex: 1,
              type: 'reply',
            },
            {
              reason: 'Rides the theme',
              suggestedText: 'Planning is procrastination',
              type: 'original',
            },
          ],
        },
      },
    });

    expect(opportunities).toEqual([
      expect.objectContaining({
        engagement: { likes: 10, retweets: 2 },
        targetAuthor: 'alice',
        targetTweetId: 'tweet-1',
        type: 'reply',
        verified: true,
      }),
      expect.objectContaining({ type: 'original', verified: false }),
    ]);
  });

  it('leaves a reply unverified when the model points outside the batch', async () => {
    const opportunities = (await actions.get(
      TWITTER_PIPELINE_ACTION_IDS.DRAFT_PARSE,
    )?.({
      input: {
        draftContext: { searchResults },
        generation: {
          opportunities: [
            {
              reason: 'Off by a mile',
              suggestedText: 'Ship it',
              tweetIndex: 99,
              type: 'reply',
            },
          ],
        },
      },
    })) as Array<{ verified: boolean; targetTweetId?: string }>;

    expect(opportunities[0].verified).toBe(false);
    expect(opportunities[0].targetTweetId).toBeUndefined();
  });

  it('surfaces the typed error instead of drafting nothing', async () => {
    const error = new LlmStructuredOutputError('twitter_opportunities', [
      {
        code: 'invalid_value',
        message: 'Invalid option',
        path: 'opportunities.0.type',
      },
    ]);
    llmDispatcherService.completeStructured.mockRejectedValue(error);

    await expect(
      actions.get(TWITTER_PIPELINE_ACTION_IDS.DRAFT_GENERATE)?.({
        input: { draftContext: { prompt: 'Pick the best replies' } },
      }),
    ).rejects.toBe(error);
  });
});

const contractFor = (actionId: string) =>
  compileActionContract(actionId, getActionDefinition(actionId) as never);
const PROVENANCE = {
  nodeId: 'node',
  runId: 'run',
  workflowId: 'workflow',
  workflowVersionId: 'version',
};

describe('TwitterPipelineService action contracts', () => {
  const request = {
    actorUserId: 'user-1',
    brandId: 'brand-1',
    organizationId: 'org-1',
    text: 'Hello',
    type: 'original' as const,
  };

  it('accepts a publish request that names who pressed publish', () => {
    expect(() =>
      contractFor(
        TWITTER_PIPELINE_ACTION_IDS.PUBLISH_RESOLVE_CREDENTIAL,
      ).validateInput({ request }, PROVENANCE),
    ).not.toThrow();
    expect(() =>
      contractFor(TWITTER_PIPELINE_ACTION_IDS.PUBLISH_SEND).validateInput(
        { credential: { credentialId: 'credential-1' }, request },
        PROVENANCE,
      ),
    ).not.toThrow();
  });

  it('accepts the structured opportunities the dispatcher returns', async () => {
    const actions = new Map<string, (context: unknown) => Promise<unknown>>();
    new TwitterPipelineService(
      { error: vi.fn(), log: vi.fn() } as never,
      {} as never,
      {
        completeStructured: vi.fn().mockResolvedValue({
          opportunities: [
            {
              reason: 'Fits',
              suggestedText: 'Short and sharp',
              tweetIndex: null,
              type: 'original',
            },
          ],
        }),
      } as never,
      {} as never,
      {} as never,
      {
        registerAction: (
          id: string,
          handler: (context: unknown) => Promise<unknown>,
        ) => actions.set(id, handler),
      } as never,
    ).onModuleInit();

    const generation = await actions.get(
      TWITTER_PIPELINE_ACTION_IDS.DRAFT_GENERATE,
    )?.({ input: { draftContext: { prompt: 'Pick the best replies' } } });

    expect(() =>
      contractFor(TWITTER_PIPELINE_ACTION_IDS.DRAFT_GENERATE).validateOutput(
        generation,
        PROVENANCE,
      ),
    ).not.toThrow();
  });

  it('accepts the tweets the search mapper returns', () => {
    const tweets = new TwitterResponseMapper().mapSearchResults({
      data: {
        data: [
          {
            author_id: 'author-1',
            created_at: '2026-01-01T00:00:00.000Z',
            id: 'tweet-1',
            public_metrics: { like_count: 1 },
            text: 'Shipping beats planning',
          },
        ],
        includes: {
          users: [{ id: 'author-1', name: 'Alice', username: 'alice' }],
        },
      },
    } as never);

    expect(() =>
      contractFor(TWITTER_PIPELINE_ACTION_IDS.SEARCH_RECENT).validateOutput(
        tweets,
        PROVENANCE,
      ),
    ).not.toThrow();
  });
});
