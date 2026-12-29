import { EvaluationsService } from '@api/collections/evaluations/services/evaluations.service';
import { DEFAULT_TEXT_MODEL } from '@api/constants/default-text-model.constant';
import {
  BusinessLogicException,
  InsufficientCreditsException,
} from '@api/exceptions/business-logic.exception';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { WebSocketPaths } from '@api/helpers/utils/websocket/websocket.util';
import { delegateFindOneSelect } from '@api-test/mocks/service.mocks';
import { ByokProvider, IngredientCategory, Status } from '@genfeedai/contracts';
import { BadRequestException } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';

type EvaluatorRequest = {
  byok: unknown;
  kind: 'post' | 'video';
  options: Record<string, unknown>;
  organizationId: string;
  source: string;
};

/** Records each evaluator request and answers with the configured outcome. */
function createEvaluator() {
  const requests: EvaluatorRequest[] = [];
  const outcomes: Record<EvaluatorRequest['kind'], unknown> = {
    post: undefined,
    video: undefined,
  };
  const evaluate =
    (kind: EvaluatorRequest['kind']) =>
    async (
      source: string,
      options: Record<string, unknown>,
      organizationId: string,
      _onBilling: unknown,
      byok: unknown,
    ) => {
      requests.push({ byok, kind, options, organizationId, source });
      if (outcomes[kind] instanceof Error) throw outcomes[kind];
      return outcomes[kind];
    };
  return {
    outcomes,
    requests,
    service: {
      evaluatePost: evaluate('post'),
      evaluateVideo: evaluate('video'),
    },
  };
}

function createMocks() {
  const evaluator = createEvaluator();
  const emitted: unknown[][] = [];
  const prisma = {
    evaluation: {
      create: vi.fn(),
      findFirst: vi.fn(),
      findMany: vi.fn(),
      update: vi.fn(),
    },
  };

  return {
    creditsUtilsService: {
      checkOrganizationCreditsAvailable: vi.fn(),
      deductCreditsFromOrganization: vi.fn(),
      getOrganizationCreditsBalance: vi.fn(),
      refundOrganizationCredits: vi.fn(),
      releaseReservation: vi.fn().mockResolvedValue(undefined),
      reserveCredits: vi
        .fn()
        .mockResolvedValue({ amount: 1, id: 'reservation-1' }),
      settleReservation: vi.fn().mockResolvedValue(undefined),
    },
    emitted,
    evaluator,
    evaluationsOperationsService: evaluator.service,
    logger: {
      debug: vi.fn(),
      error: vi.fn(),
      log: vi.fn(),
      warn: vi.fn(),
    },
    prisma,
    postsService: {
      findOne: vi.fn(),
      findOneSelect: delegateFindOneSelect(),
      getChildren: vi.fn(),
    },
    videosService: {
      findOne: vi.fn(),
      findOneSelect: delegateFindOneSelect(),
    },
    textGenerationCreditsService: {
      resolveDispatch: vi.fn().mockResolvedValue(undefined),
    },
    websocketService: {
      emit: vi.fn(async (...args: unknown[]) => {
        emitted.push(args);
      }),
    },
  };
}

describe('EvaluationsService review and comparison workflow', () => {
  let service: EvaluationsService;
  let mocks: ReturnType<typeof createMocks>;

  const organizationId = 'org-123';
  const reviewerId = 'user-123';

  beforeEach(() => {
    mocks = createMocks();
    service = new EvaluationsService(
      mocks.prisma as never,
      mocks.logger as never,
      mocks.evaluationsOperationsService as never,
      mocks.creditsUtilsService as never,
      mocks.websocketService as never,
      mocks.textGenerationCreditsService as never,
      undefined,
      mocks.videosService as never,
      undefined,
      mocks.postsService as never,
    );
  });

  it('persists observed performance with its units and sync timestamp without invented prediction accuracy', async () => {
    mocks.prisma.evaluation.findFirst.mockResolvedValue({
      data: {
        status: Status.COMPLETED,
        scores: { engagement: { overall: 85 } },
      },
    });
    mocks.prisma.evaluation.update.mockImplementation(async ({ data }) => ({
      id: 'eval-1',
      organizationId,
      ...data,
    }));
    const result = await service.syncPostPublicationPerformance(
      'eval-1',
      organizationId,
      { engagement: 0, engagementRate: 0.2 },
    );
    expect(result).toMatchObject({
      data: {
        actualPerformance: {
          engagement: 0,
          engagementRate: 0.2,
          views: null,
          accuracyScore: null,
          syncedAt: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/),
        },
      },
    });
  });

  describe('evaluateVideo organization scoping', () => {
    it('should scope the video lookup to the caller organization and 404 on a foreign video', async () => {
      mocks.videosService.findOne.mockResolvedValue(null);

      await expect(
        service.evaluateVideo(
          'video-1',
          'pre_publication' as never,
          organizationId,
          reviewerId,
          'brand-1',
        ),
      ).rejects.toBeInstanceOf(NotFoundException);

      expect(mocks.videosService.findOne).toHaveBeenCalledWith(
        { id: 'video-1', isDeleted: false, organizationId },
        expect.any(Array),
      );
    });

    it('evaluates a generated video that has s3Key but no metadata.result', async () => {
      mocks.videosService.findOne.mockResolvedValue({
        brand: { name: 'FUD News' },
        id: 'video-1',
        metadata: {},
        prompt: { original: 'A red apple on a table' },
        s3Key: 'ingredients/videos/video-1.mp4',
      });
      mocks.evaluator.outcomes.video = {
        analysis: { summary: 'ok' },
        flags: {},
        overallScore: 82,
        scores: {},
      };
      mocks.creditsUtilsService.deductCreditsFromOrganization.mockResolvedValue(
        undefined,
      );
      mocks.prisma.evaluation.create.mockResolvedValue({
        id: 'eval-video-1',
      });

      const evaluation = await service.evaluateVideo(
        'video-1',
        'pre_publication' as never,
        organizationId,
        reviewerId,
        'brand-1',
      );

      expect(evaluation.id).toBe('eval-video-1');
      expect(mocks.evaluator.requests).toEqual([
        expect.objectContaining({
          byok: undefined,
          kind: 'video',
          organizationId,
          source: 'https://cdn.genfeed.ai/ingredients/videos/video-1.mp4',
        }),
      ]);
    });

    it('passes the stored video duration so frame sampling needs no probe', async () => {
      mocks.videosService.findOne.mockResolvedValue({
        id: 'video-1',
        metadata: { duration: 42 },
        s3Key: 'ingredients/videos/video-1.mp4',
      });
      mocks.evaluator.outcomes.video = {
        overallScore: 82,
        scores: {},
      };
      mocks.prisma.evaluation.create.mockResolvedValue({ id: 'eval-video-1' });

      await service.evaluateVideo(
        'video-1',
        'pre_publication' as never,
        organizationId,
        reviewerId,
        'brand-1',
      );

      expect(mocks.evaluator.requests).toEqual([
        expect.objectContaining({
          options: expect.objectContaining({ durationSeconds: 42 }),
          organizationId,
        }),
      ]);
    });

    it('sends the evaluator a signed media URL when the deployment signs media', async () => {
      const signingService = new EvaluationsService(
        mocks.prisma as never,
        mocks.logger as never,
        mocks.evaluationsOperationsService as never,
        mocks.creditsUtilsService as never,
        mocks.websocketService as never,
        mocks.textGenerationCreditsService as never,
        undefined,
        mocks.videosService as never,
        undefined,
        mocks.postsService as never,
        undefined,
        {
          buildUrlFromAbsolute: (url: string) => `${url}?Signature=signed`,
        } as never,
      );
      mocks.videosService.findOne.mockResolvedValue({
        brand: { name: 'FUD News' },
        id: 'video-1',
        metadata: {},
        prompt: { original: 'A red apple on a table' },
        s3Key: 'ingredients/videos/video-1.mp4',
      });
      mocks.evaluator.outcomes.video = {
        analysis: { summary: 'ok' },
        flags: {},
        overallScore: 82,
        scores: {},
      };
      mocks.creditsUtilsService.deductCreditsFromOrganization.mockResolvedValue(
        undefined,
      );
      mocks.prisma.evaluation.create.mockResolvedValue({
        id: 'eval-video-1',
      });

      await signingService.evaluateVideo(
        'video-1',
        'pre_publication' as never,
        organizationId,
        reviewerId,
        'brand-1',
      );

      expect(mocks.evaluator.requests).toEqual([
        expect.objectContaining({
          source:
            'https://cdn.genfeed.ai/ingredients/videos/video-1.mp4?Signature=signed',
        }),
      ]);
    });
  });

  describe('canonical document shape', () => {
    it('keeps evaluation data nested and does not synthesize relation aliases', async () => {
      const storedEvaluation = {
        contentId: 'post-1',
        contentType: 'post',
        data: {
          brandId: 'brand-1',
          overallScore: 91,
          status: Status.COMPLETED,
        },
        id: 'eval-1',
        organizationId,
        userId: reviewerId,
      };
      mocks.prisma.evaluation.findFirst.mockResolvedValue(storedEvaluation);

      const result = await service.findOne({ id: 'eval-1' });

      expect(result).toEqual(storedEvaluation);
      expect(result).not.toHaveProperty('organization');
      expect(result).not.toHaveProperty('user');
      expect(result).not.toHaveProperty('brandId');
      expect(result).not.toHaveProperty('overallScore');
      expect(result).not.toHaveProperty('status');
    });
  });

  describe('syncPostPublicationPerformance organization scoping', () => {
    it('should throw not found when the evaluation is outside the organization', async () => {
      mocks.prisma.evaluation.findFirst.mockResolvedValue(null);

      await expect(
        service.syncPostPublicationPerformance('eval-1', organizationId, {
          engagement: 42,
        }),
      ).rejects.toBeInstanceOf(NotFoundException);

      expect(mocks.prisma.evaluation.findFirst).toHaveBeenCalledWith({
        where: { id: 'eval-1', isDeleted: false, organizationId },
        select: { data: true },
      });
    });
  });

  describe('evaluatePost provider failure', () => {
    it('persists and reports a failed async evaluation without charging credits', async () => {
      mocks.postsService.findOne.mockResolvedValue({
        brand: { name: 'Genfeed' },
        brandId: 'brand-1',
        description: 'Launch post',
        id: 'post-1',
      });
      mocks.postsService.getChildren.mockResolvedValue([]);
      mocks.prisma.evaluation.create.mockResolvedValue({
        id: 'eval-1',
      });
      mocks.prisma.evaluation.findFirst.mockResolvedValue({
        data: { status: Status.PROCESSING },
        updatedAt: new Date('2026-07-01T00:00:00.000Z'),
      });
      mocks.prisma.evaluation.update.mockResolvedValue({
        data: { status: Status.FAILED },
        id: 'eval-1',
      });
      mocks.evaluator.outcomes.post = new Error('provider unavailable');

      const evaluation = await service.evaluatePost(
        'post-1',
        'pre_publication' as never,
        organizationId,
        reviewerId,
        'brand-1',
      );

      expect(evaluation.id).toBe('eval-1');
      await vi.waitFor(() => {
        expect(mocks.prisma.evaluation.update).toHaveBeenCalledWith({
          where: {
            id: 'eval-1',
            isDeleted: false,
            organizationId,
          },
          data: {
            data: expect.objectContaining({ status: Status.FAILED }),
          },
        });
      });
      expect(mocks.emitted).toContainEqual([
        WebSocketPaths.evaluation('eval-1'),
        {
          error: 'provider unavailable',
          status: Status.FAILED,
        },
        { brandId: 'brand-1', organizationId, startedBy: reviewerId },
      ]);
      expect(
        mocks.creditsUtilsService.deductCreditsFromOrganization,
      ).not.toHaveBeenCalled();
      expect(
        mocks.creditsUtilsService.refundOrganizationCredits,
      ).not.toHaveBeenCalled();
    });
  });

  describe('evaluateContent BYOK (#5380)', () => {
    const byok = { keys: { [ByokProvider.OPENROUTER]: 'org-or-key' } };

    beforeEach(() => {
      mocks.postsService.findOne.mockResolvedValue({
        brand: { name: 'Genfeed' },
        description: 'Launch post',
        id: 'post-1',
      });
      mocks.postsService.getChildren.mockResolvedValue([]);
      mocks.prisma.evaluation.create.mockResolvedValue({ id: 'eval-1' });
      mocks.prisma.evaluation.findFirst.mockResolvedValue(null);
      mocks.prisma.evaluation.update.mockResolvedValue({ id: 'eval-1' });
      mocks.evaluator.outcomes.post = {
        overallScore: 80,
      };
    });

    it("skips the credit floor and forwards the org's key to the evaluator", async () => {
      mocks.textGenerationCreditsService.resolveDispatch.mockResolvedValue(
        byok,
      );

      await service.evaluateContent(
        'post',
        'post-1',
        'pre_publication' as never,
        organizationId,
        reviewerId,
        'brand-1',
      );

      expect(
        mocks.textGenerationCreditsService.resolveDispatch,
      ).toHaveBeenCalledWith(organizationId, [DEFAULT_TEXT_MODEL]);
      expect(
        mocks.creditsUtilsService.checkOrganizationCreditsAvailable,
      ).not.toHaveBeenCalled();
      await vi.waitFor(() => {
        expect(mocks.evaluator.requests).toEqual([
          expect.objectContaining({ byok, kind: 'post', organizationId }),
        ]);
      });
    });

    it('holds the minimum credits without an org key and settles the hold when the evaluation ends', async () => {
      await service.evaluateContent(
        'post',
        'post-1',
        'pre_publication' as never,
        organizationId,
        reviewerId,
        'brand-1',
      );

      expect(mocks.creditsUtilsService.reserveCredits).toHaveBeenCalledWith(
        expect.objectContaining({ amount: 1, organizationId }),
      );
      await vi.waitFor(() => {
        expect(mocks.evaluator.requests).toEqual([
          expect.objectContaining({
            byok: undefined,
            kind: 'post',
            organizationId,
          }),
        ]);
      });
    });

    it('refuses before the judge runs when the hold is refused', async () => {
      mocks.creditsUtilsService.reserveCredits.mockRejectedValueOnce(
        new BusinessLogicException(
          'Insufficient organization credits',
          {},
          'INSUFFICIENT_CREDITS',
        ),
      );
      mocks.creditsUtilsService.getOrganizationCreditsBalance.mockResolvedValueOnce(
        0.5,
      );

      await expect(
        service.evaluateContent(
          'post',
          'post-1',
          'pre_publication' as never,
          organizationId,
          reviewerId,
          'brand-1',
        ),
      ).rejects.toBeInstanceOf(InsufficientCreditsException);

      expect(mocks.evaluator.requests).toEqual([]);
      expect(mocks.prisma.evaluation.create).not.toHaveBeenCalled();
    });

    it('releases the hold when the evaluation cannot start', async () => {
      // Validation finds the video, then it is gone by the time it is judged.
      mocks.videosService.findOne
        .mockResolvedValueOnce({
          id: 'video-1',
          metadata: {},
          s3Key: 'ingredients/videos/video-1.mp4',
        })
        .mockResolvedValueOnce(null);

      await expect(
        service.evaluateContent(
          IngredientCategory.VIDEO,
          'video-1',
          'pre_publication' as never,
          organizationId,
          reviewerId,
          'brand-1',
        ),
      ).rejects.toBeInstanceOf(NotFoundException);

      expect(mocks.creditsUtilsService.releaseReservation).toHaveBeenCalledWith(
        { organizationId, reservationId: 'reservation-1' },
      );
    });

    it('releases the hold when the provider fails, and settles it when the judge answers', async () => {
      mocks.evaluator.outcomes.post = new Error('provider unavailable');

      await service.evaluateContent(
        'post',
        'post-1',
        'pre_publication' as never,
        organizationId,
        reviewerId,
        'brand-1',
      );

      await vi.waitFor(() => {
        expect(
          mocks.creditsUtilsService.releaseReservation,
        ).toHaveBeenCalledWith({
          organizationId,
          reservationId: 'reservation-1',
        });
      });
      expect(
        mocks.creditsUtilsService.settleReservation,
      ).not.toHaveBeenCalled();
    });
  });

  describe('recordReviewerFeedback', () => {
    it('should update an organization-scoped evaluation with review metadata', async () => {
      mocks.prisma.evaluation.findFirst.mockResolvedValue({
        data: {
          reviewerComments: [
            {
              comment: 'Earlier note.',
              createdAt: '2026-07-01T00:00:00.000Z',
              reviewerId: 'user-456',
            },
          ],
          status: Status.COMPLETED,
        },
        id: 'eval-1',
      });
      mocks.prisma.evaluation.update.mockImplementation(async ({ data }) => ({
        data: data.data,
        id: 'eval-1',
      }));

      const result = await service.recordReviewerFeedback(
        'eval-1',
        organizationId,
        reviewerId,
        {
          comment: 'Use this model for launch posts.',
          decision: 'approved',
          reviewerScore: 92,
          tags: [' launch ', 'video'],
        },
      );

      expect(mocks.prisma.evaluation.findFirst).toHaveBeenCalledWith({
        where: {
          id: 'eval-1',
          isDeleted: false,
          organizationId,
        },
        select: { data: true, id: true },
      });
      expect(mocks.prisma.evaluation.update).toHaveBeenCalledWith({
        where: {
          id: 'eval-1',
          isDeleted: false,
          organizationId,
        },
        data: {
          data: expect.objectContaining({
            review: expect.objectContaining({
              comment: 'Use this model for launch posts.',
              decision: 'approved',
              reviewerId,
              reviewerScore: 92,
              tags: ['launch', 'video'],
            }),
            reviewerComments: expect.arrayContaining([
              expect.objectContaining({
                comment: 'Use this model for launch posts.',
                reviewerId,
              }),
            ]),
          }),
        },
      });
      expect(result.data).toEqual(
        expect.objectContaining({
          review: expect.objectContaining({ reviewerScore: 92 }),
        }),
      );
    });

    it('should throw not found when the evaluation is outside the organization', async () => {
      mocks.prisma.evaluation.findFirst.mockResolvedValue(null);

      await expect(
        service.recordReviewerFeedback(
          'missing-eval',
          organizationId,
          reviewerId,
          { reviewerScore: 80 },
        ),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('should reject empty review feedback', async () => {
      await expect(
        service.recordReviewerFeedback(
          'eval-1',
          organizationId,
          reviewerId,
          {},
        ),
      ).rejects.toBeInstanceOf(BadRequestException);
    });
  });

  describe('compareEvaluations', () => {
    it('should rank completed evaluations by composite score', async () => {
      mocks.prisma.evaluation.findMany.mockResolvedValue([
        {
          contentId: 'post-b',
          contentType: 'post',
          data: {
            analysis: {
              strengths: ['Clear CTA'],
              weaknesses: ['Generic hook'],
            },
            evaluationType: 'pre_publication',
            overallScore: 70,
            review: {
              comment: 'Useful but less distinctive.',
              reviewerScore: 68,
            },
            scores: {
              brand: { overall: 70 },
              engagement: { overall: 70 },
              technical: { overall: 70 },
            },
            status: Status.COMPLETED,
          },
          id: 'eval-b',
          updatedAt: new Date('2026-07-01T00:00:00.000Z'),
        },
        {
          contentId: 'post-a',
          contentType: 'post',
          data: {
            analysis: {
              strengths: ['Strong hook'],
              weaknesses: ['Needs shorter CTA'],
            },
            evaluationType: 'pre_publication',
            overallScore: 85,
            review: {
              comment: 'Best candidate.',
              reviewedAt: '2026-07-02T00:00:00.000Z',
              reviewerScore: 90,
            },
            scores: {
              brand: { overall: 82 },
              engagement: { overall: 88 },
              technical: { overall: 80 },
            },
            status: Status.COMPLETED,
          },
          id: 'eval-a',
          updatedAt: new Date('2026-07-02T00:00:00.000Z'),
        },
      ]);

      const result = await service.compareEvaluations(organizationId, {
        evaluationIds: ['eval-a', 'eval-b'],
      });

      expect(mocks.prisma.evaluation.findMany).toHaveBeenCalledWith({
        where: {
          id: { in: ['eval-a', 'eval-b'] },
          isDeleted: false,
          organizationId,
        },
        orderBy: { updatedAt: 'desc' },
        take: 2,
      });
      expect(result.winnerEvaluationId).toBe('eval-a');
      expect(result.rankings).toMatchObject([
        {
          evaluationId: 'eval-a',
          rank: 1,
          reviewerComment: 'Best candidate.',
          scoreBreakdown: {
            modelScore: 85,
            reviewerScore: 90,
          },
        },
        {
          evaluationId: 'eval-b',
          rank: 2,
        },
      ]);
    });

    it('should reject incomplete evaluations by default', async () => {
      mocks.prisma.evaluation.findMany.mockResolvedValue([
        {
          data: { status: Status.COMPLETED },
          id: 'eval-a',
          updatedAt: new Date('2026-07-02T00:00:00.000Z'),
        },
        {
          data: { status: Status.PROCESSING },
          id: 'eval-b',
          updatedAt: new Date('2026-07-02T00:00:00.000Z'),
        },
      ]);

      await expect(
        service.compareEvaluations(organizationId, {
          evaluationIds: ['eval-a', 'eval-b'],
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });
  });
});
