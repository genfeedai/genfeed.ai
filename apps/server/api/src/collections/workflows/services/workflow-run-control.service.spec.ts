import { runWithActionOrigin } from '@api/action-origin/action-origin.context';
import {
  IN_APP_CALLERS,
  OUTSIDE_CALLERS,
} from '@api/action-origin/youtube-app-only.testing';
import { AgentCreditLimitError } from '@api/collections/agent-strategies/services/agent-strategy-spend-limits.util';
import { WorkflowRunControlService } from '@api/collections/workflows/services/workflow-run-control.service';
import { BusinessLogicException } from '@api/exceptions/business-logic.exception';
import { createStepChargeLedger } from '@api/shared/testing/step-charge-ledger.fixture';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const step = (id: string, actionId: string) => ({
  data: { config: { actionId, parameters: {} }, label: id },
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
  const service = new WorkflowRunControlService(
    { findOne } as never,
    {} as never,
    { findOne: findRun } as never,
    { getOrganizationCreditsBalance: getBalance } as never,
    { quoteRun } as never,
  );
  const estimate = (nodeIds?: string[]) =>
    service.validateCredits({
      actorUserId: 'user-1',
      nodeIds,
      organizationId: 'org-1',
      workflowId: 'wf-1',
    });
  const saveWorkflow = (
    nodes: object[],
    { brandId = 'brand-1' }: { brandId?: string | null } = {},
  ) =>
    findOne.mockResolvedValue({
      brandId,
      edges: [],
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
  });

  it('estimates a run without promising a ceiling across re-pricing', async () => {
    saveWorkflow([
      input,
      step('image', 'imageGen'),
      step('script', 'talkingHeadScript'),
    ]);
    quoteRun.mockResolvedValue({
      breakdown: [
        {
          credits: 12,
          estimatedCredits: 12,
          nodeId: 'image',
        },
        { nodeId: 'script', credits: 3 },
      ],
    });
    const quote = await estimate();
    expect(quote).not.toHaveProperty('maximumCredits');
    expect(quote).toMatchObject({
      totalCredits: 15,
      estimatedCredits: 15,
    });
  });

  it('includes the lip-sync estimate in the price of a run', async () => {
    getBalance.mockResolvedValue(29.87);
    saveWorkflow([step('image', 'imageGen'), step('lips', 'lipSync')]);
    quoteRun.mockResolvedValue({
      breakdown: [
        { credits: 12, nodeId: 'image' },
        { credits: 30, estimatedCredits: 30, nodeId: 'lips' },
      ],
    });

    expect(await estimate()).toMatchObject({
      breakdown: [{ credits: 12 }, { credits: 30, nodeType: 'lipSync' }],
      estimatedCredits: 42,
      hasInsufficientCredits: true,
      totalCredits: 42,
    });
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
      step('speech', 'textToSpeech'),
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

    expect(breakdown.map(({ credits }) => credits)).toEqual([
      0, 3, 3, 15, 0, 0,
    ]);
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

  it('counts collecting the result as free, so the run still has a total', async () => {
    saveWorkflow([
      step('image', 'imageGen'),
      step('output', 'workflow.collect-output'),
    ]);

    expect(await estimate()).toMatchObject({ totalCredits: 12 });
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

describe('WorkflowRunControlService.resumeFromFailed', () => {
  it('answers a retry over a credit limit with 422 and the limit reached', async () => {
    const service = new WorkflowRunControlService(
      { findOne: async () => ({ id: 'wf-1' }) } as never,
      {
        continueExistingExecution: async () => {
          throw new AgentCreditLimitError('strategy-1', {
            isHeldByActiveRuns: true,
            kind: 'brand',
          });
        },
      } as never,
      {
        findOne: async () => ({
          failedNodeId: 'node-1',
          id: 'run-1',
          status: 'FAILED',
          workflowId: 'wf-1',
        }),
      } as never,
      {} as never,
      {} as never,
    );

    const refused = await service
      .resumeFromFailed('wf-1', 'run-1', 'user-1', 'org-1')
      .catch((error: unknown) => error);

    expect(refused).toBeInstanceOf(BusinessLogicException);
    const exception = refused as BusinessLogicException;
    expect(exception.getStatus()).toBe(422);
    expect(exception.getResponse()).toMatchObject({
      code: 'AGENT_CREDIT_LIMIT_REACHED',
      detail: expect.stringContaining("brand's daily credit limit"),
      meta: { isHeldByActiveRuns: true, limit: 'brand' },
    });
  });
});

describe('WorkflowRunControlService.resumeFromFailed on settled funding', () => {
  it('refuses with the way forward and leaves the run failed', async () => {
    const run = {
      failedNodeId: 'node-1',
      generationBilling: { dispatchClosed: true },
      id: 'run-1',
      status: 'FAILED',
      workflowId: 'wf-1',
    };
    const service = new WorkflowRunControlService(
      { findOne: async () => ({ id: 'wf-1' }) } as never,
      {
        continueExistingExecution: async () => {
          run.status = 'RUNNING';
          return { status: run.status };
        },
      } as never,
      { findOne: async () => run } as never,
      {} as never,
      {} as never,
    );

    await expect(
      service.resumeFromFailed('wf-1', 'run-1', 'user-1', 'org-1'),
    ).rejects.toThrow('Start a new run instead.');
    expect(run.status).toBe('FAILED');
  });
});

describe('WorkflowRunControlService.getExecutionLogs', () => {
  const service = new WorkflowRunControlService(
    {} as never,
    {} as never,
    {
      findOne: async () => ({
        id: 'run-1',
        nodeResults: [
          {
            nodeId: 'trigger',
            nodeType: 'commentTrigger',
            output: {
              commentId: 'comment-1',
              platform: 'youtube',
              text: 'private comment',
            },
            status: 'completed',
          },
        ],
        status: 'completed',
      }),
    } as never,
    {} as never,
    {} as never,
  );
  const readLogs = async () =>
    JSON.stringify(await service.getExecutionLogs('wf-1', 'run-1', 'org-1'));

  it.each(OUTSIDE_CALLERS)(
    'keeps YouTube channel data from %s',
    async (_name, context) => {
      const logs = await runWithActionOrigin(context, readLogs);
      expect(logs).toContain('commentTrigger');
      expect(logs).not.toContain('private comment');
    },
  );

  it.each(IN_APP_CALLERS)('shows it to %s', async (_name, context) => {
    expect(await runWithActionOrigin(context, readLogs)).toContain(
      'private comment',
    );
  });
});
