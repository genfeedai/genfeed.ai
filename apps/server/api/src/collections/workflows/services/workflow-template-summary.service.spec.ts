import { buildArticleHeaderPromptWorkflowDefinition } from '@api/collections/articles/services/article-header-prompt-workflow-definition';
import {
  articleGenerationChildWorkflow,
  buildArticleGenerationWorkflowDefinition,
} from '@api/collections/articles/services/article-workflow-definitions';
import type { ModelCreditQuoteService } from '@api/collections/models/services/model-credit-quote.service';
import { WorkflowTemplateSummaryService } from '@api/collections/workflows/services/workflow-template-summary.service';
import type { SystemWorkflowRunnerService } from '@api/collections/workflows/system-workflow-runner.service';
import { dailyPublishingAccountDefinition } from '@api/collections/workflows/templates/daily-publishing-workflow.template';
import { assessWorkflowPublishing } from '@api/collections/workflows/utils/workflow-publishing.util';
import {
  getToolsForSurface,
  toMcpTools,
  toSeparateMcpTools,
  toSeparateWorkflowTools,
} from '@genfeedai/actions';

/** The listed `/mcp/chatgpt` operation that does what a workflow step does. */
const SAME_WORK = [
  ['imageGen', 'generate_image'],
  ['videoGen', 'generate_video'],
  ['aiAvatarVideo', 'generate_avatar_video'],
  ['textToSpeech', 'generate_voiceover'],
  ['reframe', 'reframe_image'],
  ['videoStitch', 'merge_videos'],
  ['llm', 'write_content'],
  ['postGen', 'write_content'],
  ['search_knowledge', 'search_knowledge'],
  ['read_knowledge_source', 'read_knowledge_source'],
  ['attachPostIngredient', 'create_post'],
  ['capture_knowledge', 'save_knowledge_source'],
  ['publish', 'publish_post_now'],
  ['sendEmail', 'send_newsletter'],
] as const;

describe('WorkflowTemplateSummaryService', () => {
  const quoteByKey = vi.fn();
  const systemWorkflows = new Map(
    [
      buildArticleGenerationWorkflowDefinition(),
      articleGenerationChildWorkflow(),
      buildArticleHeaderPromptWorkflowDefinition(),
      dailyPublishingAccountDefinition(),
    ].map((workflow) => [workflow.canonicalId, workflow]),
  );
  const getWorkflow = vi.fn((id: string) => systemWorkflows.get(id));
  const service = new WorkflowTemplateSummaryService(
    { quoteByKey } as unknown as ModelCreditQuoteService,
    { getWorkflow } as unknown as SystemWorkflowRunnerService,
  );

  beforeEach(() => {
    quoteByKey.mockReset();
  });

  it('names the workflows that reach outside the workspace, and the one it cannot tell', async () => {
    quoteByKey.mockResolvedValue(1);
    const summaries = await service.list('org-1');
    const keysOf = (effect: string) =>
      summaries
        .filter((summary) => summary.effect === effect)
        .map(({ key }) => key)
        .sort();

    expect(keysOf('external')).toEqual([
      'content-loop',
      'daily-brand-social-publishing',
      'daily-trend-loop',
      'daily-trends-digest',
      'provider-integration-post',
      'release-x-post',
    ]);
    // The steps of the article workflows it starts declare no outbound class.
    expect(keysOf('unknown')).toEqual(['weekly-article-batch']);
  });

  it('gives a catalog workflow the open-world mark of the action that does the same', async () => {
    quoteByKey.mockResolvedValue(1);
    const actions = toSeparateMcpTools(toMcpTools(getToolsForSurface('mcp')));
    const workflows = toSeparateWorkflowTools(
      (await service.list('org-1')).map((summary) => ({
        ...summary,
        id: summary.key,
      })),
    );
    const markOf = (name: string) =>
      [...actions, ...workflows].find((tool) => tool.name === name)?.annotations
        .openWorldHint;

    expect(markOf('generate_image')).toBe(true);
    expect(markOf('run_single_image')).toBe(markOf('generate_image'));
    expect(markOf('run_image_to_video')).toBe(markOf('generate_video'));
    expect(markOf('write_content')).toBe(false);
    expect(markOf('run_founder_x_post')).toBe(markOf('write_content'));
  });

  it('calls a workflow destructive when it can change what exists or bill an outside account, and only then', async () => {
    quoteByKey.mockResolvedValue(1);
    const internal = (await service.list('org-1')).filter(
      ({ effect, isDestructive }) => effect === 'internal' && isDestructive,
    );
    expect(internal.map(({ key }) => key).sort()).toEqual([
      // These can bill the organization's own provider account.
      'avatar-ugc-heygen',
      'avatar-ugc-x-landscape-heygen',
      'generate-speaking-scenes',
      'localize-existing-ad',
      // It refreshes a saved source.
      'source-maintenance',
      'story-credits-song',
      'story-film-render',
      'story-film-speech',
      'story-radio-play',
      'ugc-creator-swap',
      // It changes a draft.
      'weekly-brand-ai-content-loop',
    ]);
  });

  it.each(SAME_WORK)(
    'marks the step %s and the action %s alike',
    async (actionId, name) => {
      const { isDestructive, isOpenWorld } = await assessWorkflowPublishing(
        {
          nodes: [
            {
              data: { config: { actionId } },
              id: 'step',
              type: 'genfeedAction',
            },
          ],
        },
        async () => undefined,
      );
      const action = toSeparateMcpTools(
        toMcpTools(getToolsForSurface('mcp')),
      ).find((tool) => tool.name === name);
      expect(action?.annotations).toMatchObject({
        destructiveHint: isDestructive,
        openWorldHint: isOpenWorld,
      });
    },
  );

  it('does not guess when a workflow it starts cannot be read', async () => {
    getWorkflow.mockImplementation(() => undefined);
    await expect(
      service.get('weekly-article-batch', 'org-1'),
    ).resolves.toMatchObject({ effect: 'unknown' });
    getWorkflow.mockImplementation((id: string) => systemWorkflows.get(id));
  });

  it('quotes all three thumbnails at the tier used by default dispatch', async () => {
    quoteByKey.mockImplementation(async (model, dimensions) => {
      if (
        model === 'google/nano-banana-3' &&
        dimensions.providerInput?.resolution === '1K'
      )
        return 6;
      throw new Error('Missing resolution tier');
    });

    const summary = await service.get('youtube-thumbnail-script', 'org-1');

    expect(summary?.estimate).toEqual({
      credits: 18,
      oneVariationCredits: 6,
      status: 'quoted',
      unpricedNodeIds: [],
    });
  });

  it('prices image-to-video with the model tariff of its default model', async () => {
    quoteByKey.mockResolvedValue(48);

    const summary = await service.get('image-to-video', 'org-1');

    expect(quoteByKey).toHaveBeenCalledWith('alibaba/happywan', {
      duration: 8,
      providerInput: { resolution: '1080p' },
      organizationId: 'org-1',
      outputs: 1,
      requests: 1,
    });
    expect(summary?.inputs.map((input) => input.key)).toEqual([
      'startImage',
      'endImage',
      'motionPrompt',
    ]);
    expect(summary?.estimate).toEqual({
      credits: 48,
      status: 'quoted',
      unpricedNodeIds: [],
    });
  });

  it('quotes the requested resolution for each camera move and its master sheet', async () => {
    quoteByKey.mockImplementation(async (model, dimensions) => {
      if (
        model === 'alibaba/happywan' &&
        dimensions.providerInput?.resolution === '720p' &&
        dimensions.duration === 3
      )
        return 45;
      if (
        model === 'google/nano-banana-pro' &&
        dimensions.providerInput?.resolution === '4K'
      )
        return 45;
      throw new Error('Unpriced tier');
    });
    expect(
      (await service.get('camera-motion-test', 'org-1'))?.estimate,
    ).toEqual({ status: 'quoted', credits: 90, unpricedNodeIds: [] });
    expect(
      (await service.get('fashion-camera-loop', 'org-1'))?.estimate,
    ).toEqual({ status: 'quoted', credits: 450, unpricedNodeIds: [] });
  });

  it('never calls a workflow free when it lip-syncs', async () => {
    const summary = await service.get('localize-existing-ad', 'org-1');

    expect(summary?.estimate).toEqual({
      credits: null,
      status: 'unavailable',
      unpricedNodeIds: ['lips'],
    });
  });

  it('calls exactly the workflows with no paid step free', async () => {
    quoteByKey.mockResolvedValue(1);

    const free = (await service.list('org-1'))
      .filter(({ estimate }) => estimate.status === 'free')
      .map(({ key }) => key)
      .sort();

    expect(free).toEqual([
      'ad-remix-review',
      'assemble-dialogue-scenes',
      'compose-video-scenes',
      'content-loop',
      'daily-trend-loop',
      'daily-trends-digest',
      'founder-newsletter',
      'founder-x-post',
      'founder-x-thread',
      'launch-kit',
      'local-footage-to-reel',
      'provider-integration-post',
      'release-loop',
      'release-x-post',
      'source-maintenance',
      'story-film-script',
      'story-film-speech',
      'story-picture-book',
      'youtube-recap-thumbnail',
      'youtube-shorts-cover',
    ]);
  });

  it('says the price is unavailable when the tariff cannot be quoted', async () => {
    quoteByKey.mockRejectedValue(new Error('Pricing is unavailable'));

    const summary = await service.get('image-to-video', 'org-1');

    expect(summary?.estimate).toEqual({
      credits: null,
      status: 'unavailable',
      unpricedNodeIds: ['video-gen'],
    });
  });

  it('returns nothing for a key that is not in the catalog', async () => {
    expect(await service.get('not-a-workflow', 'org-1')).toBeUndefined();
    expect(await service.get('constructor', 'org-1')).toBeUndefined();
  });

  it('lists every template once with its summary', async () => {
    quoteByKey.mockResolvedValue(3);

    const summaries = await service.list('org-1');

    expect(summaries.length).toBeGreaterThan(30);
    expect(
      summaries.find((entry) => entry.key === 'single-video'),
    ).toBeTruthy();
    expect(JSON.stringify(summaries).length).toBeLessThan(120_000);
  });
});
