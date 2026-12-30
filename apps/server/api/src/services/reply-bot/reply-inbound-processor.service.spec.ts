import { ReplyInboundProcessorService } from '@api/services/reply-bot/reply-inbound-processor.service';
import { REPLY_INGESTION_ACTION_IDS } from '@api/services/reply-bot/reply-ingestion-workflow-definition';
import { getActionDefinition } from '@genfeedai/actions';
import { Platform } from '@genfeedai/contracts';
import type { IReplyIntentClassification } from '@genfeedai/contracts/interfaces';
import { SystemWorkflowDispatchClass } from '@genfeedai/contracts/queue';
import { compileActionContract } from '@genfeedai/workflows/engine';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const INBOUND_INPUT = {
  brandId: 'brand-1',
  commentAuthorUsername: 'viewer',
  commentId: 'comment-1',
  commentText: 'Great video',
  organizationId: 'org-1',
  parentPostId: 'video-1',
  parentPostPreview: 'How we ship weekly',
  platform: Platform.YOUTUBE as const,
  receivedAt: new Date().toISOString(),
  source: 'xaa' as const,
};

const PROVENANCE = {
  nodeId: 'node',
  runId: 'run',
  workflowId: 'workflow',
  workflowVersionId: 'version',
};

function contractFor(actionId: string) {
  const action = getActionDefinition(actionId);
  if (!action) throw new Error(`Missing action ${actionId}`);
  return compileActionContract(actionId, {
    inputSchema: action.inputSchema as Readonly<Record<string, unknown>>,
    outputSchema: action.outputSchema as Readonly<Record<string, unknown>>,
  });
}

describe('ReplyInboundProcessorService workflow boundary', () => {
  const workflowRunner = {
    registerAction: vi.fn(),
    registerWorkflow: vi.fn(),
    runWorkflow: vi.fn(),
  };
  const workflowQueue = { queueSystemWorkflow: vi.fn() };
  const processedTweetsService = {
    isProcessed: vi.fn().mockResolvedValue(false),
    markAsProcessed: vi.fn(),
  };
  const botActivitiesService = {
    create: vi.fn(),
    findIntentReviewHold: vi.fn().mockResolvedValue(null),
  };
  const authorReplyLoopService = {
    findActiveResponder: vi.fn(),
  };
  const replyIntentClassifierService = { classify: vi.fn() };
  const credential = { findMany: vi.fn() };
  let service: ReplyInboundProcessorService;

  /** The prepare action as the workflow runner would invoke it. */
  async function prepareInbound(
    classification: IReplyIntentClassification,
  ): Promise<Record<string, unknown>> {
    replyIntentClassifierService.classify.mockResolvedValueOnce(classification);
    service.onModuleInit();
    const prepare = workflowRunner.registerAction.mock.calls.find(
      ([actionId]) => actionId === REPLY_INGESTION_ACTION_IDS.PREPARE_INBOUND,
    )?.[1] as (request: {
      input: Record<string, unknown>;
    }) => Promise<Record<string, unknown>>;

    return prepare({ input: { request: INBOUND_INPUT } });
  }

  beforeEach(() => {
    vi.clearAllMocks();
    credential.findMany.mockResolvedValue([]);
    // A comment left to a person is never classified; drop its unused answer.
    replyIntentClassifierService.classify.mockReset();
    processedTweetsService.isProcessed.mockResolvedValue(false);
    botActivitiesService.findIntentReviewHold.mockResolvedValue(null);
    botActivitiesService.create.mockResolvedValue({ id: 'activity-1' });
    authorReplyLoopService.findActiveResponder.mockResolvedValue({
      botConfigId: 'bot-1',
      userId: 'user-1',
    });
    service = new ReplyInboundProcessorService(
      processedTweetsService as never,
      botActivitiesService as never,
      authorReplyLoopService as never,
      workflowRunner as never,
      workflowQueue as never,
      replyIntentClassifierService as never,
      asPrismaService({ credential }),
      {
        releaseCooldown: async () => undefined,
        reserveCooldown: async () => ({ allowed: true }),
      } as never,
    );
  });

  it('leaves a comment by another brand of the organization to a person', async () => {
    credential.findMany.mockResolvedValue([{ externalHandle: '@Viewer' }]);
    const preparation = await prepareInbound({
      confidence: 0.95,
      intent: 'question',
      isAutoSkip: false,
      isNeedsReview: false,
      source: 'decision',
    });

    expect(preparation).toMatchObject({
      items: [],
      outcome: { skipped: true, success: true },
    });
    // Processed comments leave the inbox, where a person can still answer it.
    expect(processedTweetsService.markAsProcessed).not.toHaveBeenCalled();
  });

  it('prepares no reply when the account lookup fails', async () => {
    credential.findMany.mockRejectedValue(new Error('no database'));

    await expect(
      prepareInbound({
        confidence: 0.95,
        intent: 'question',
        isAutoSkip: false,
        isNeedsReview: false,
        source: 'decision',
      }),
    ).rejects.toThrow('no database');
    expect(processedTweetsService.markAsProcessed).not.toHaveBeenCalled();
  });

  describe('confidence gate', () => {
    it('prepares an auto-reply the send workflow accepts', async () => {
      const preparation = await prepareInbound({
        confidence: 0.95,
        intent: 'question',
        isAutoSkip: false,
        isNeedsReview: false,
        source: 'decision',
      });
      const [request] = preparation.items as unknown[];

      contractFor(REPLY_INGESTION_ACTION_IDS.PREPARE_INBOUND).validateOutput(
        preparation,
        PROVENANCE,
      );
      expect(() =>
        contractFor('author-reply.resolve-intent').validateInput(
          { request },
          PROVENANCE,
        ),
      ).not.toThrow();
    });

    it('auto-replies on a confident non-skip intent', async () => {
      const preparation = await prepareInbound({
        confidence: 0.95,
        intent: 'question',
        isAutoSkip: false,
        isNeedsReview: false,
        source: 'decision',
      });

      expect(preparation.items).toEqual([
        expect.objectContaining({
          intent: 'question',
          intentConfidence: 0.95,
          // Carried through so the send workflow neither re-decides nor
          // records the answer as an operator override.
          intentSource: 'decision',
        }),
      ]);
      expect(processedTweetsService.markAsProcessed).not.toHaveBeenCalled();
    });

    it('auto-skips and closes out a confident spam intent', async () => {
      const preparation = await prepareInbound({
        confidence: 0.97,
        intent: 'spam',
        isAutoSkip: true,
        isNeedsReview: false,
        source: 'decision',
      });

      expect(preparation.items).toEqual([]);
      expect(preparation.outcome).toMatchObject({
        skipped: true,
        success: true,
      });
      expect(processedTweetsService.markAsProcessed).toHaveBeenCalledOnce();
    });

    it('queues an uncertain comment for a person instead of guessing', async () => {
      const preparation = await prepareInbound({
        confidence: 0.4,
        intent: 'spam',
        isAutoSkip: false,
        isNeedsReview: true,
        source: 'regex',
      });

      expect(preparation.items).toEqual([]);
      expect(preparation.outcome).toMatchObject({
        skipped: true,
        success: true,
      });
      // Marking it processed would drop it out of the author inbox, which is
      // exactly where the person is meant to find it.
      expect(processedTweetsService.markAsProcessed).not.toHaveBeenCalled();
      // The hold: the same skipped activity the orchestrator path writes.
      expect(botActivitiesService.create).toHaveBeenCalledWith(
        expect.objectContaining({
          intent: 'spam',
          intentConfidence: 0.4,
          isIntentNeedsReview: true,
          organizationId: 'org-1',
          skipReason: 'needs_review',
          status: 'skipped',
          triggerTweetId: 'comment-1',
          userId: 'user-1',
        }),
      );
    });

    it('never decides a comment already queued for a person again', async () => {
      botActivitiesService.findIntentReviewHold.mockResolvedValue({
        id: 'activity-9',
        isIntentNeedsReview: true,
      });

      const preparation = await prepareInbound({
        confidence: 0.99,
        intent: 'spam',
        isAutoSkip: true,
        isNeedsReview: false,
        source: 'decision',
      });

      // A redelivered webhook replaces this comment's terminal job. Without
      // the hold it would be classified again and, confident this time,
      // auto-skipped or auto-replied behind the person's back.
      expect(replyIntentClassifierService.classify).not.toHaveBeenCalled();
      expect(preparation.items).toEqual([]);
      expect(preparation.outcome).toMatchObject({
        skipped: true,
        success: true,
      });
      expect(processedTweetsService.markAsProcessed).not.toHaveBeenCalled();
    });
  });

  it('registers the inbound graph and its atomic actions', () => {
    service.onModuleInit();

    expect(workflowRunner.registerWorkflow).toHaveBeenCalledOnce();
    expect(workflowRunner.registerAction).toHaveBeenCalledWith(
      REPLY_INGESTION_ACTION_IDS.PREPARE_INBOUND,
      expect.any(Function),
    );
    expect(workflowRunner.registerAction).toHaveBeenCalledWith(
      REPLY_INGESTION_ACTION_IDS.FINALIZE_INBOUND,
      expect.any(Function),
    );
  });

  it('queues webhook intake as a deterministic system workflow', async () => {
    workflowQueue.queueSystemWorkflow.mockResolvedValueOnce('job-1');
    const input = INBOUND_INPUT;

    await expect(service.enqueue(input)).resolves.toEqual({ jobId: 'job-1' });
    expect(workflowQueue.queueSystemWorkflow).toHaveBeenCalledWith(
      expect.objectContaining({ inputValues: { request: input } }),
      'reply-inbound-org-1-comment-1',
      {
        dispatchClass: SystemWorkflowDispatchClass.BACKGROUND,
      },
    );
  });
});
