import { WorkflowRunControlService } from '@api/collections/workflows/services/workflow-run-control.service';
import { BusinessLogicException } from '@api/exceptions/business-logic.exception';
import { createStepChargeLedger } from '@api/shared/testing/step-charge-ledger.fixture';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const step = (id: string, actionId: string, parameters: object = {}) => ({
  data: { config: { actionId, parameters }, label: id },
  id,
  position: { x: 0, y: 0 },
  type: 'genfeedAction',
});
const input = {
  data: { config: {}, label: 'Topic' },
  id: 'topic',
  position: { x: 0, y: 0 },
  type: 'workflowInput',
};

describe('WorkflowRunControlService.validateCredits', () => {
  const findOne = vi.fn();
  const getBalance = vi.fn();
  const quoteRun = vi.fn();
  const findRun = vi.fn();
  const resolveApiKey = vi.fn();
  const estimateSpeech = vi.fn();
  const service = new WorkflowRunControlService(
    { findOne } as never,
    {} as never,
    { findOne: findRun } as never,
    { getOrganizationCreditsBalance: getBalance } as never,
    { quoteRun } as never,
    { resolveApiKey } as never,
    { estimate: estimateSpeech } as never,
  );
  const estimate = (
    nodeIds?: string[],
    inputValues?: Record<string, unknown>,
  ) =>
    service.validateCredits({
      actorUserId: 'user-1',
      inputValues,
      nodeIds,
      organizationId: 'org-1',
      workflowId: 'wf-1',
    });
  const saveWorkflow = (
    nodes: object[],
    {
      brandId = 'brand-1',
      edges = [],
    }: { brandId?: string | null; edges?: object[] } = {},
  ) =>
    findOne.mockResolvedValue({
      brandId,
      edges,
      id: 'wf-1',
      nodes,
      versionId: 'version-1',
    });

  beforeEach(() => {
    vi.resetAllMocks();
    getBalance.mockResolvedValue(100);
    quoteRun.mockResolvedValue({
      breakdown: [{ credits: 12, nodeId: 'image' }],
      totalCredits: 12,
    });
    // One credit per character, or 50 for a text that is not written yet.
    estimateSpeech.mockImplementation(async ({ text }: { text?: string }) => ({
      credits: text ? text.length : 50,
      isEstimate: !text,
    }));
  });

  it('prices a media step with the quote that funds the run', async () => {
    saveWorkflow([input, step('image', 'imageGen')]);

    expect(await estimate()).toEqual({
      availableCredits: 100,
      breakdown: [
        { credits: 0, nodeId: 'topic', nodeType: 'workflowInput' },
        { credits: 12, nodeId: 'image', nodeType: 'imageGen' },
      ],
      hasInsufficientCredits: false,
      totalCredits: 12,
    });
  });

  it('says when the balance does not cover the run', async () => {
    getBalance.mockResolvedValue(11);
    saveWorkflow([step('image', 'imageGen')]);

    expect(await estimate()).toMatchObject({
      hasInsufficientCredits: true,
      totalCredits: 12,
    });
  });

  it.each([
    ['a post generation step', 'postGen'],
    ['an unknown step', 'removed-action'],
  ])('gives no total when the workflow has %s', async (_name, actionId) => {
    getBalance.mockResolvedValue(0);
    saveWorkflow([step('image', 'imageGen'), step('other', actionId)]);

    expect(await estimate()).toMatchObject({
      hasInsufficientCredits: false,
      totalCredits: null,
    });
  });

  it('shows the price the charged steps charge, and 0 for a step that never charges', async () => {
    saveWorkflow([
      step('reframe', 'reframe'),
      step('script', 'talkingHeadScript'),
      step('seo', 'iterativeSeoRefine'),
      step('text', 'llm'),
      step('stitch', 'videoStitch'),
    ]);
    const { breakdown, totalCredits } = await estimate();

    const ledger = createStepChargeLedger();
    const scope = {
      executionId: 'execution-1',
      nodeId: 'step-1',
      organizationId: 'org-1',
      userId: 'user-1',
    };
    const work = async () => undefined;
    await ledger.stepCharge.run('talkingHeadScript', scope, work);
    await ledger.stepCharge.run('iterativeSeoRefine', scope, work);
    const reframe = await ledger.stepCharge.fundReframe({
      ...scope,
      isVideo: false,
    });
    await reframe.bind('output-1');

    expect(breakdown.map(({ credits }) => credits)).toEqual([3, 3, 15, 0, 0]);
    expect(totalCredits).toBe(
      100 - ledger.balance() + ledger.outputHolds()['output-1'],
    );
  });

  it('shows the step prices a held clip-chain run charges', async () => {
    const nodes = [
      step('frame', 'videoFrameExtract'),
      step('qa', 'videoQa'),
      step('stitch', 'videoStitch'),
    ];
    findOne.mockResolvedValue({
      brandId: 'brand-1',
      edges: [],
      id: 'wf-1',
      metadata: { credits: { reservationId: 'hold-1', reservedCredits: 40 } },
      nodes,
      versionId: 'version-1',
    });
    const held = await estimate();
    expect(held.breakdown.map(({ credits }) => credits)).toEqual([2, 1, 1]);
    expect(held.totalCredits).toBe(4);

    saveWorkflow(nodes);
    expect((await estimate()).totalCredits).toBe(0);
  });

  it('prices speech by the text typed on the step', async () => {
    saveWorkflow([
      step('speech', 'textToSpeech', {
        brandId: 'brand-2',
        model: 'voice-model',
        text: 'Hello',
      }),
    ]);

    const result = await estimate();
    expect(result).toMatchObject({ totalCredits: 5 });
    expect(result).not.toHaveProperty('isEstimate');
    expect(estimateSpeech).toHaveBeenCalledWith({
      brandId: 'brand-2',
      model: 'voice-model',
      organizationId: 'org-1',
      text: 'Hello',
    });
  });

  it('prices speech by the workflow input that feeds it', async () => {
    saveWorkflow([input, step('speech', 'textToSpeech')], {
      edges: [
        { id: 'e', source: 'topic', target: 'speech', targetHandle: 'text' },
      ],
    });

    expect(await estimate(undefined, { topic: 'Hi there' })).toMatchObject({
      totalCredits: 8,
    });
  });

  it('labels speech an estimate, and never blocks on it, when a step writes its text', async () => {
    getBalance.mockResolvedValue(10);
    saveWorkflow([step('script', 'llm'), step('speech', 'textToSpeech')], {
      edges: [
        { id: 'e', source: 'script', target: 'speech', targetHandle: 'text' },
      ],
    });

    expect(await estimate()).toMatchObject({
      breakdown: [
        { credits: 0, nodeId: 'script' },
        { credits: 50, isEstimate: true, nodeId: 'speech' },
      ],
      hasInsufficientCredits: false,
      isEstimate: true,
      totalCredits: 50,
    });
  });

  it('shows 0 for speech on the own ElevenLabs key', async () => {
    resolveApiKey.mockResolvedValue({ apiKey: 'own-key' });
    saveWorkflow([step('speech', 'textToSpeech'), step('reframe', 'reframe')]);

    expect(await estimate()).toMatchObject({ totalCredits: 3 });
  });

  it('gives no total when the workflow is not ready to be priced', async () => {
    quoteRun.mockRejectedValue(new BusinessLogicException('Prompt is missing'));
    saveWorkflow([step('image', 'imageGen')]);

    expect(await estimate()).toMatchObject({ totalCredits: null });
  });

  it('gives no total when the media step has no brand', async () => {
    saveWorkflow([step('image', 'imageGen')], { brandId: null });

    expect(await estimate()).toMatchObject({ totalCredits: null });
  });

  it('does not hide an unexpected failure', async () => {
    quoteRun.mockRejectedValue(new Error('database is down'));
    saveWorkflow([step('image', 'imageGen')]);

    await expect(estimate()).rejects.toThrow();
  });

  it('prices only the chosen steps', async () => {
    saveWorkflow([step('image', 'imageGen'), step('text', 'llm')]);

    const result = await estimate(['image']);
    expect(result.totalCredits).toBe(12);
    expect(result.breakdown.map(({ nodeId }) => nodeId)).toEqual(['image']);
  });

  describe('when a saved run is started again', () => {
    const estimateAgain = (organizationId = 'org-1') =>
      service.validateCredits({
        actorUserId: 'user-1',
        organizationId,
        runId: 'run-1',
        workflowId: 'wf-1',
      });

    beforeEach(() => {
      getBalance.mockResolvedValue(20);
      saveWorkflow([step('image', 'imageGen')]);
      // Four variations by default, 12 credits each.
      quoteRun.mockImplementation(async ({ trigger }) => {
        const credits = 12 * (trigger.data.variations ?? 4);
        return {
          breakdown: [{ credits, nodeId: 'image' }],
          totalCredits: credits,
        };
      });
      findRun.mockImplementation(async ({ id, organizationId, workflowId }) =>
        id === 'run-1' && organizationId === 'org-1' && workflowId === 'wf-1'
          ? { id, inputValues: { variations: 1 } }
          : null,
      );
    });

    it('prices the inputs about to be sent over those of that run', async () => {
      const result = await service.validateCredits({
        actorUserId: 'user-1',
        inputValues: { variations: 2 },
        organizationId: 'org-1',
        runId: 'run-1',
        workflowId: 'wf-1',
      });

      expect(result.totalCredits).toBe(24);
      expect(result.hasInsufficientCredits).toBe(true);
    });

    it('prices the inputs of that run, not the defaults', async () => {
      expect(await estimate()).toMatchObject({
        hasInsufficientCredits: true,
        totalCredits: 48,
      });
      expect(await estimateAgain()).toMatchObject({
        hasInsufficientCredits: false,
        totalCredits: 12,
      });
    });

    it('does not price a run of another organization', async () => {
      await expect(estimateAgain('org-2')).rejects.toThrow();
      expect(quoteRun).not.toHaveBeenCalled();
    });
  });
});
