import type { CreditsUtilsService } from '@api/collections/credits/services/credits.utils.service';
import {
  admitBreakoutGenerationContinuation,
  type BreakoutGenerationAdmission,
} from '@api/collections/outliers/services/breakout-generation-admission.util';
import type { BreakoutOutputQualityService } from '@api/collections/outliers/services/breakout-output-quality.service';
import { bindBreakoutPostArtifact } from '@api/collections/outliers/services/breakout-output-recovery.util';
import type { BreakoutReviewHandoffService } from '@api/collections/outliers/services/breakout-review-handoff.service';
import {
  type BreakoutTextOutputGenerationRequest,
  BreakoutTextOutputGenerationService,
} from '@api/collections/outliers/services/breakout-text-output-generation.service';
import type { PostsService } from '@api/collections/posts/services/posts.service';
import type { BrandedTextGenerationService } from '@api/services/branded-text-generation/branded-text-generation.service';
import type {
  BrandedTextGenerationOutcomeV1,
  BrandedTextGenerationRequestV1,
} from '@api/services/branded-text-generation/branded-text-generation.types';
import type { TextGenerationCreditsService } from '@api/services/byok/text-generation-credits.service';
import {
  ByokProvider,
  CreditReservationStatus,
  Platform,
  PostFormat,
  TargetExecutionState,
} from '@genfeedai/contracts';
import { GENERATE_CONTENT_TEXT_CREDITS } from '@genfeedai/contracts/constants';
import type { Prisma } from '@genfeedai/prisma';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock(
  '@api/collections/outliers/services/breakout-generation-admission.util',
  () => ({
    admitBreakoutGenerationContinuation: vi.fn(async () => undefined),
    runWithBreakoutGenerationAdmission: async <T>(
      _tx: unknown,
      _admission: unknown,
      run: () => Promise<T>,
    ) => run(),
  }),
);
vi.mock(
  '@api/collections/outliers/services/breakout-output-recovery.util',
  () => ({
    bindBreakoutPostArtifact: vi.fn(async () => ({ status: 'bound' })),
  }),
);

function fixture(thread = false) {
  const reauthorize = vi.fn(async (_tx: Prisma.TransactionClient) => undefined);
  const admission: BreakoutGenerationAdmission = {
    scope: {
      version: 1,
      organizationId: 'org-a',
      brandId: 'brand-a',
      strategyId: 'strategy-a',
      platform: Platform.TWITTER,
      format: thread ? 'thread' : 'text',
    },
    credentialId: 'account-a',
    responseId: 'response-a',
    outputId: 'output-a',
    actorUserId: 'user-a',
    workflowExecutionId: 'execution-a',
    componentKey: 'generation-a:caption',
    reauthorize,
  };
  const request: BreakoutTextOutputGenerationRequest = {
    admission,
    label: 'Follow-up',
    acceptSegment: (text) => text.length <= 280,
    input: {
      schemaVersion: 1,
      organizationId: 'org-a',
      brandId: 'brand-a',
      actorId: 'user-a',
      requestKey: 'generation-a',
      candidateIndex: 0,
      surface: 'workflow',
      contentType: thread ? 'thread' : 'post',
      format: admission.scope.format,
      mode: 'approved_brand',
      originalPrompt: 'Make a useful original follow-up',
      provider: 'openrouter',
      model: 'openai/gpt-4o-mini',
      generationParameters: { maxTokens: 500, temperature: 0.8 },
      platform: Platform.TWITTER,
      destinationCredentialId: 'account-a',
      workflowExecutionId: 'execution-a',
      knowledgeSourceIds: [],
      knowledgeSpaceIds: [],
    },
    privateLearning:
      null as unknown as BrandedTextGenerationRequestV1['privateLearning'],
  };
  const tx = {
    breakoutResponseOutput: {
      findFirst: vi.fn(async () => ({ generationKey: 'generation-a' })),
    },
    post: { updateMany: vi.fn(async () => ({ count: 1 })) },
  } as unknown as Prisma.TransactionClient;
  const prisma = {
    ...tx,
    $transaction: vi.fn(
      async <T>(run: (tx: Prisma.TransactionClient) => Promise<T>) => run(tx),
    ),
  };
  const posts = { create: vi.fn(async () => ({ id: 'post-a' })) };
  const credits = {
    reserveCredits: vi.fn(async () => ({
      id: 'hold-a',
      status: CreditReservationStatus.RESERVED,
    })),
    findReservationForWorkload: vi.fn(
      async (): Promise<{ id: string } | null> => null,
    ),
    settleReservation: vi.fn(async () => undefined),
  };
  const textCredits = {
    resolveDispatch: vi.fn<TextGenerationCreditsService['resolveDispatch']>(
      async () => undefined,
    ),
  };
  const receipt = {
    state: 'ready',
    compliance: 'passed',
    execution: { providerAttemptRef: 'openrouter:actual-1' },
  } as BrandedTextGenerationOutcomeV1['receipt'];
  const run = async (
    normal: BrandedTextGenerationRequestV1,
  ): Promise<BrandedTextGenerationOutcomeV1> => {
    await normal.resolveApiKey(normal.input.model);
    await normal.admitDispatch?.();
    const text = thread
      ? 'First segment\n\nSecond segment'
      : 'One useful follow-up';
    if (!normal.acceptText(text)) throw new Error('channel_limit');
    const { postId } = await normal.persistText(text);
    return { kind: 'completed', receipt, postId, text, hasNewDispatch: true };
  };
  const generation = { generate: vi.fn(run), generateThread: vi.fn(run) };
  const quality = {
    evaluate: vi.fn(async () => ({
      state: 'approved',
      scoreId: 'actual-score',
    })),
  };
  const review = {
    queue: vi.fn(async () => ({ turboRunId: 'review-run-a' })),
  };
  const service = new BreakoutTextOutputGenerationService(
    asPrismaService(prisma),
    generation as unknown as BrandedTextGenerationService,
    textCredits as unknown as TextGenerationCreditsService,
    credits as unknown as CreditsUtilsService,
    posts as unknown as PostsService,
    quality as unknown as BreakoutOutputQualityService,
    review as unknown as BreakoutReviewHandoffService,
  );
  return {
    service,
    request,
    reauthorize,
    prisma,
    tx,
    posts,
    credits,
    textCredits,
    generation,
    receipt,
    quality,
    review,
  };
}

describe('breakout text provider consumer', () => {
  beforeEach(() => vi.clearAllMocks());
  it('uses the original actor, deterministic paid component and ordinary draft before binding quote lineage', async () => {
    const h = fixture();
    await h.service.generate(h.request);
    expect(h.quality.evaluate).toHaveBeenCalledWith({
      admission: h.request.admission,
      postId: 'post-a',
    });
    expect(h.credits.reserveCredits).toHaveBeenCalledWith(
      expect.objectContaining({
        amount: GENERATE_CONTENT_TEXT_CREDITS,
        actorUserId: 'user-a',
        brandId: 'brand-a',
        workloadId: 'generation-a:caption',
        idempotencyKey: 'generation:generation-a:caption',
      }),
    );
    expect(h.posts.create).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: 'user-a',
        platform: Platform.TWITTER,
        credentialId: 'account-a',
        targetExecutionState: TargetExecutionState.DRAFT,
        ingredients: [],
      }),
      [],
      { skipsDailyPace: true },
    );
    expect(h.credits.settleReservation).toHaveBeenCalledWith(
      expect.objectContaining({
        reservationId: 'hold-a',
        actualAmount: GENERATE_CONTENT_TEXT_CREDITS,
        settlementIdempotencyKey: 'generation-a:caption:settled',
      }),
    );
    expect(bindBreakoutPostArtifact).toHaveBeenCalledWith(
      h.tx,
      expect.objectContaining({
        responseId: 'response-a',
        outputId: 'output-a',
        postId: 'post-a',
      }),
    );
  });
  it('queues a draft the receipt left for brand review, keeps it linked and still scores it', async () => {
    const h = fixture();
    Object.assign(h.receipt, {
      state: 'needs_review',
      compliance: 'unverified',
    });
    const order: string[] = [];
    h.review.queue.mockImplementation(async () => {
      order.push('review');
      return { turboRunId: 'review-run-a' };
    });
    h.quality.evaluate.mockImplementation(async () => {
      order.push('quality');
      return { state: 'approved', scoreId: 'actual-score' };
    });
    expect(await h.service.generate(h.request)).toMatchObject({
      kind: 'completed',
      postId: 'post-a',
    });
    expect(bindBreakoutPostArtifact).toHaveBeenCalledOnce();
    expect(h.review.queue).toHaveBeenCalledWith(h.request.admission, {
      postId: 'post-a',
      generationKey: 'generation-a',
    });
    expect(order).toEqual(['review', 'quality']);
    expect(h.tx.post.updateMany).not.toHaveBeenCalled();
  });
  it('does not queue a draft the receipt cleared', async () => {
    const h = fixture();
    await h.service.generate(h.request);
    expect(h.review.queue).not.toHaveBeenCalled();
  });
  it('keeps a brand-blocked draft linked and held without review or scoring', async () => {
    const h = fixture();
    h.generation.generate.mockImplementation(async (normal) => {
      await normal.resolveApiKey(normal.input.model);
      await normal.admitDispatch?.();
      const { postId } = await normal.persistText('One useful follow-up');
      return {
        kind: 'stopped',
        receipt: h.receipt,
        postId,
        reasonCode: 'brand_validation_blocked',
        hasNewDispatch: true,
      };
    });
    expect(await h.service.generate(h.request)).toMatchObject({
      kind: 'stopped',
      reasonCode: 'brand_validation_blocked',
    });
    expect(bindBreakoutPostArtifact).toHaveBeenCalledOnce();
    expect(h.review.queue).not.toHaveBeenCalled();
    expect(h.quality.evaluate).not.toHaveBeenCalled();
    expect(h.tx.post.updateMany).not.toHaveBeenCalled();
  });
  it('discards a paid draft it cannot link instead of orphaning it and reports why', async () => {
    const h = fixture();
    vi.mocked(bindBreakoutPostArtifact).mockResolvedValueOnce({
      status: 'held',
      reason: 'receipt_invalid',
    });
    expect(await h.service.generate(h.request)).toMatchObject({
      kind: 'stopped',
      postId: null,
      reasonCode: 'breakout_artifact_binding_held:receipt_invalid',
    });
    expect(h.tx.post.updateMany).toHaveBeenCalledWith({
      where: expect.objectContaining({
        organizationId: 'org-a',
        brandId: 'brand-a',
        credentialId: 'account-a',
        breakoutOutputId: null,
        targetExecutionState: TargetExecutionState.DRAFT,
        OR: [{ id: 'post-a' }, { parentId: 'post-a' }],
        isDeleted: false,
      }),
      data: { isDeleted: true },
    });
    expect(h.review.queue).not.toHaveBeenCalled();
    expect(h.quality.evaluate).not.toHaveBeenCalled();
  });
  describe('caption of a visual output', () => {
    function caption(
      format: 'image' | 'carousel' | 'video' | 'short' = 'image',
    ) {
      const h = fixture();
      Object.assign(h.request.admission.scope, { format });
      h.request.isVisualCaption = true;
      h.request.input.format = 'text';
      return h;
    }
    it('writes a plain text draft but neither binds, queues nor scores it: composition does', async () => {
      const h = caption('carousel');
      expect(await h.service.generate(h.request)).toMatchObject({
        kind: 'completed',
        postId: 'post-a',
      });
      expect(h.posts.create).toHaveBeenCalledWith(
        expect.objectContaining({
          category: 'TEXT',
          format: PostFormat.STANDARD,
          targetExecutionState: TargetExecutionState.DRAFT,
          ingredients: [],
        }),
        [],
        { skipsDailyPace: true },
      );
      expect(bindBreakoutPostArtifact).not.toHaveBeenCalled();
      expect(h.review.queue).not.toHaveBeenCalled();
      expect(h.quality.evaluate).not.toHaveBeenCalled();
      expect(h.credits.reserveCredits).toHaveBeenCalledWith(
        expect.objectContaining({ workloadId: 'generation-a:caption' }),
      );
    });
    it('discards a caption the receipt stopped, since nothing will compose it', async () => {
      const h = caption();
      h.generation.generate.mockImplementation(async (normal) => {
        await normal.resolveApiKey(normal.input.model);
        await normal.admitDispatch?.();
        const { postId } = await normal.persistText('One useful follow-up');
        return {
          kind: 'stopped',
          receipt: h.receipt,
          postId,
          reasonCode: 'brand_validation_blocked',
          hasNewDispatch: true,
        };
      });
      expect(await h.service.generate(h.request)).toMatchObject({
        kind: 'stopped',
      });
      expect(h.tx.post.updateMany).toHaveBeenCalledWith({
        where: expect.objectContaining({
          OR: [{ id: 'post-a' }, { parentId: 'post-a' }],
          breakoutOutputId: null,
        }),
        data: { isDeleted: true },
      });
      expect(bindBreakoutPostArtifact).not.toHaveBeenCalled();
    });
    it('refuses a caption request that is not a text post of a visual output', async () => {
      const h = fixture();
      h.request.isVisualCaption = true;
      await expect(h.service.generate(h.request)).rejects.toThrow(
        'request_scope_changed',
      );
      const thread = caption();
      thread.request.input.format = 'thread';
      await expect(thread.service.generate(thread.request)).rejects.toThrow(
        'request_scope_changed',
      );
      expect(thread.posts.create).not.toHaveBeenCalled();
    });
  });
  it('saves every accepted thread segment with the canonical root relationship', async () => {
    const h = fixture(true);
    await h.service.generate(h.request);
    expect(h.generation.generate).not.toHaveBeenCalled();
    expect(h.posts.create).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        format: PostFormat.THREAD,
        description: 'First segment',
        order: 0,
      }),
      [],
      { skipsDailyPace: true },
    );
    expect(h.posts.create).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        format: PostFormat.THREAD,
        description: 'Second segment',
        parentId: 'post-a',
        order: 1,
      }),
      [],
    );
  });
  it('discards a partly written thread instead of leaving paid segments nothing refers to', async () => {
    const h = fixture(true);
    h.posts.create
      .mockResolvedValueOnce({ id: 'post-a' })
      .mockRejectedValueOnce(new Error('segment write failed'));
    await expect(h.service.generate(h.request)).rejects.toThrow(
      'segment write failed',
    );
    expect(h.tx.post.updateMany).toHaveBeenCalledWith({
      where: expect.objectContaining({
        OR: [{ id: 'post-a' }, { parentId: 'post-a' }],
        breakoutOutputId: null,
      }),
      data: { isDeleted: true },
    });
    expect(h.quality.evaluate).not.toHaveBeenCalled();
  });
  it('uses one real BYOK resolution while retaining fresh growth admission and skipping a platform hold', async () => {
    const h = fixture();
    h.textCredits.resolveDispatch.mockResolvedValue({
      keys: { [ByokProvider.OPENROUTER]: 'fixture-private-key' },
    });
    await h.service.generate(h.request);
    expect(admitBreakoutGenerationContinuation).toHaveBeenCalled();
    expect(h.textCredits.resolveDispatch).toHaveBeenCalledOnce();
    expect(h.credits.reserveCredits).not.toHaveBeenCalled();
    expect(h.credits.settleReservation).not.toHaveBeenCalled();
  });
  it('never reissues a hold or provider call when the normal receipt is already in progress', async () => {
    const h = fixture();
    h.generation.generate.mockResolvedValue({
      kind: 'in_progress',
      receipt: { execution: null } as BrandedTextGenerationOutcomeV1['receipt'],
      hasNewDispatch: false,
    });
    await h.service.generate(h.request);
    expect(h.credits.reserveCredits).not.toHaveBeenCalled();
    expect(h.credits.settleReservation).not.toHaveBeenCalled();
    expect(h.posts.create).not.toHaveBeenCalled();
  });
  it('holds an expired/released price receipt without starting new provider work or creating a draft', async () => {
    const h = fixture();
    h.credits.reserveCredits.mockResolvedValue({
      id: 'hold-a',
      status: CreditReservationStatus.RELEASED,
    });
    await expect(h.service.generate(h.request)).rejects.toThrow(
      'hold_not_dispatchable',
    );
    expect(h.posts.create).not.toHaveBeenCalled();
    expect(h.credits.settleReservation).not.toHaveBeenCalled();
  });
  it('requires the exact persisted generation key and captured actor before private model/key reads', async () => {
    const h = fixture();
    h.request.input.actorId = 'creator-is-not-the-actor';
    await expect(h.service.generate(h.request)).rejects.toThrow(
      'request_scope_changed',
    );
    expect(h.textCredits.resolveDispatch).not.toHaveBeenCalled();
    expect(h.posts.create).not.toHaveBeenCalled();
  });
});
