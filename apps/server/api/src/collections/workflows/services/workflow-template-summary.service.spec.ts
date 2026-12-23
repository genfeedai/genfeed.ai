import { buildArticleHeaderPromptWorkflowDefinition } from '@api/collections/articles/services/article-header-prompt-workflow-definition';
import {
  articleGenerationChildWorkflow,
  buildArticleGenerationWorkflowDefinition,
} from '@api/collections/articles/services/article-workflow-definitions';
import type { ModelCreditQuoteService } from '@api/collections/models/services/model-credit-quote.service';
import { WorkflowTemplateSummaryService } from '@api/collections/workflows/services/workflow-template-summary.service';
import type { SystemWorkflowRunnerService } from '@api/collections/workflows/system-workflow-runner.service';
import { dailyPublishingAccountDefinition } from '@api/collections/workflows/templates/daily-publishing-workflow.template';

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
