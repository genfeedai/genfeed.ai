import type { AuthenticatedUser } from '@api/auth/interfaces/authenticated-user.interface';
import { PostGenerationService } from '@api/collections/posts/services/post-generation.service';
import { SocialInboxController } from '@api/collections/social-inbox/controllers/social-inbox.controller';
import { SocialInboxService } from '@api/collections/social-inbox/services/social-inbox.service';
import { SocialInboxSuggestedReplyService } from '@api/collections/social-inbox/services/social-inbox-suggested-reply.service';
import { SocialInboxSyncWorkflowService } from '@api/collections/social-inbox/services/social-inbox-sync-workflow.service';
import { CreditsGuard } from '@api/helpers/guards/credits/credits.guard';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { SubscriptionGuard } from '@api/helpers/guards/subscription/subscription.guard';
import { ValidationPipe } from '@api/helpers/pipes/validation.pipe';
import { ActivityRecorderService } from '@api/services/activity-recording/activity-recorder.service';
import { NotificationsPublisherService } from '@api/services/notifications/publisher/notifications-publisher.service';
import { ReplyGenerationService } from '@api/services/reply-bot/reply-generation.service';
import { testTextTaskModel } from '@api/services/text-task-model/text-task-model.fixture';
import { TextTaskModelService } from '@api/services/text-task-model/text-task-model.service';
import { TurboRewriteCreditsGuard } from '@api/services/turbo-run/turbo-rewrite-credits.guard';
import { TurboRunController } from '@api/services/turbo-run/turbo-run.controller';
import { TurboRunService } from '@api/services/turbo-run/turbo-run.service';
import { turboRunItemRows } from '@api/services/turbo-run/turbo-run-item-rows.testing';
import { TurboRunRewriteService } from '@api/services/turbo-run/turbo-run-rewrite.service';
import { TurboRunWorkflowService } from '@api/services/turbo-run/turbo-run-workflow.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { ReviewDecision, TurboRunItemStatus } from '@genfeedai/contracts';
import { TURBO_REWRITE_QUEUE } from '@genfeedai/contracts/queue';
import { LoggerService } from '@libs/logger/logger.service';
import { getQueueToken } from '@nestjs/bullmq';
import { HttpException, type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { NextFunction, Request, Response } from 'express';
import request from 'supertest';
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

const conversationId = 'cconversation00000000000001';
const date = new Date('2026-09-27T10:00:00Z');

describe('Manual actions HTTP routes', () => {
  let app: INestApplication;
  let hasCredits = true;
  const enhanceDescription = vi.fn().mockResolvedValue('Rewritten');
  const generateReply = vi
    .fn()
    .mockResolvedValue({ text: 'Suggested response' });
  const rewriteQueue = {
    add: vi.fn(
      async (_name: string, _data: unknown, opts: { jobId: string }) => ({
        id: opts.jobId,
      }),
    ),
    getDeduplicationJobId: vi.fn().mockResolvedValue(null),
    getJob: vi.fn(),
  };
  const approveItems = vi.fn().mockResolvedValue({ id: 'run-1', items: [] });
  const credits = {
    admit: vi.fn(
      async (
        admission: { creditsConfig?: unknown },
        config: Record<string, unknown>,
      ) => {
        if (!hasCredits) throw new HttpException('Insufficient credits', 402);
        admission.creditsConfig = { ...config, amount: 2 };
        return true;
      },
    ),
    canActivate: vi.fn(async () => {
      if (!hasCredits) throw new HttpException('Insufficient credits', 402);
      return true;
    }),
  };
  const db = {
    turboRun: {
      findFirst: vi.fn(
        ({
          where,
        }: {
          where: { organizationId: string; isDeleted: boolean };
        }) =>
          where.organizationId === 'org-1' && where.isDeleted === false
            ? {
                id: 'run-1',
                brandId: 'brand-1',
                updatedAt: date,
                turboRunItems: turboRunItemRows([
                  {
                    id: 'item-1',
                    platform: 'linkedin',
                    caption: 'Old',
                    status: TurboRunItemStatus.COMPLETED,
                    reviewDecision: ReviewDecision.UNSET,
                  },
                ]),
              }
            : null,
      ),
    },
    post: { findMany: vi.fn().mockResolvedValue([]) },
    socialConversation: {
      findFirst: vi.fn(
        ({
          where,
        }: {
          where: { organizationId: string; isDeleted: boolean };
        }) =>
          where.organizationId === 'org-1' && where.isDeleted === false
            ? {
                id: conversationId,
                brandId: 'brand-1',
                platform: 'linkedin',
                conversationType: 'dm',
              }
            : null,
      ),
    },
    socialMessage: {
      findMany: vi
        .fn()
        .mockResolvedValue([
          { body: 'Hello', direction: 'inbound', senderName: 'Taylor' },
        ]),
    },
  };

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [TurboRunController, SocialInboxController],
      providers: [
        { provide: BrandAccessService, useValue: {} },
        TurboRunRewriteService,
        TurboRewriteCreditsGuard,
        SocialInboxSuggestedReplyService,
        { provide: TurboRunService, useValue: { approveItems } },
        { provide: TurboRunWorkflowService, useValue: {} },
        { provide: getQueueToken(TURBO_REWRITE_QUEUE), useValue: rewriteQueue },
        {
          provide: ActivityRecorderService,
          useValue: {
            record: vi.fn().mockResolvedValue({ id: 'activity-1' }),
            update: vi.fn(),
          },
        },
        {
          provide: NotificationsPublisherService,
          useValue: { publishBackgroundTaskUpdate: vi.fn() },
        },
        { provide: PostGenerationService, useValue: { enhanceDescription } },
        {
          provide: ReplyGenerationService,
          useValue: {
            generateReply,
            assertCreditsAvailable: async () => {
              if (!hasCredits)
                throw new HttpException('Insufficient credits', 402);
            },
          },
        },
        { provide: SocialInboxService, useValue: {} },
        { provide: SocialInboxSyncWorkflowService, useValue: {} },
        { provide: PrismaService, useValue: db },
        { provide: CreditsGuard, useValue: credits },
        { provide: TextTaskModelService, useValue: testTextTaskModel() },
        { provide: LoggerService, useValue: { error: vi.fn(), log: vi.fn() } },
      ],
    })
      .overrideGuard(RolesGuard)
      .useValue({ canActivate: () => true })
      .overrideGuard(SubscriptionGuard)
      .useValue({ canActivate: () => true })
      .overrideGuard(CreditsGuard)
      .useValue(credits)
      .compile();
    app = module.createNestApplication();
    app.use(
      (
        req: Request & { user?: AuthenticatedUser },
        _res: Response,
        next: NextFunction,
      ) => {
        req.user = {
          id: 'user-1',
          userId: 'user-1',
          organizationId: req.header('x-test-org') ?? 'org-1',
          brandId: 'other-ui-brand',
        };
        next();
      },
    );
    app.useGlobalPipes(new ValidationPipe());
    await app.init();
  });
  afterAll(async () => app.close());
  beforeEach(() => {
    vi.clearAllMocks();
    hasCredits = true;
  });

  it('queues the rewrite and answers 202 before any caption is generated', async () => {
    const response = await request(app.getHttpServer())
      .post('/turbo-runs/run-1/rewrite-jobs')
      .send({ itemIds: ['item-1'] })
      .expect(202);
    expect(response.body).toMatchObject({
      turboRunId: 'run-1',
      itemIds: ['item-1'],
      status: 'queued',
    });
    expect(response.body.id).toMatch(/^turbo-rewrite-run-1-/);
    expect(rewriteQueue.add).toHaveBeenCalledOnce();
    expect(enhanceDescription).not.toHaveBeenCalled();
    expect(approveItems).not.toHaveBeenCalled();
    expect(credits.admit).toHaveBeenCalledWith(
      expect.objectContaining({ creditsOutputCount: 1 }),
      expect.objectContaining({
        isReservationDeferred: true,
        source: 'post-enhance',
      }),
    );
  });
  it('returns 404 across organizations for Turbo rewrite', async () => {
    await request(app.getHttpServer())
      .post('/turbo-runs/run-1/rewrite-jobs')
      .set('x-test-org', 'org-2')
      .send({ itemIds: ['item-1'] })
      .expect(404);
    expect(rewriteQueue.add).not.toHaveBeenCalled();
  });
  it("hides another organization's rewrite progress", async () => {
    rewriteQueue.getJob.mockResolvedValue({
      data: {
        turboRunId: 'run-1',
        itemIds: ['item-1'],
        organizationId: 'org-2',
      },
      getState: vi.fn().mockResolvedValue('active'),
      id: 'job-1',
      progress: 0,
      returnvalue: null,
    });
    await request(app.getHttpServer())
      .get('/turbo-runs/run-1/rewrite-jobs/job-1')
      .expect(404);
    await request(app.getHttpServer())
      .post('/turbo-runs/run-1/rewrite-jobs/job-1/cancel')
      .expect(404);
  });
  it('guards rewrite credits while keeping approval free', async () => {
    hasCredits = false;
    await request(app.getHttpServer())
      .post('/turbo-runs/run-1/rewrite-jobs')
      .send({ itemIds: ['item-1'] })
      .expect(402);
    expect(rewriteQueue.add).not.toHaveBeenCalled();
    await request(app.getHttpServer())
      .post('/turbo-runs/run-1/items/action')
      .send({ action: 'approve', itemIds: ['item-1'] })
      .expect(200);
    expect(approveItems).toHaveBeenCalledOnce();
  });
  it('no longer rewrites synchronously through the item action route', async () => {
    await request(app.getHttpServer())
      .post('/turbo-runs/run-1/items/action')
      .send({ action: 'rewrite', itemIds: ['item-1'] })
      .expect(400);
    expect(enhanceDescription).not.toHaveBeenCalled();
  });
  it('returns a serialized suggested reply for the conversation brand', async () => {
    const response = await request(app.getHttpServer())
      .post(`/messages/${conversationId}/suggested-reply`)
      .send({})
      .expect(200);
    expect(response.body.data.attributes.draft).toBe('Suggested response');
    expect(generateReply).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationId: 'org-1',
        brandId: 'brand-1',
        platform: 'linkedin',
        conversationType: 'dm',
      }),
    );
  });
  it('returns 404 across organizations for suggested replies', async () => {
    await request(app.getHttpServer())
      .post(`/messages/${conversationId}/suggested-reply`)
      .set('x-test-org', 'org-2')
      .send({})
      .expect(404);
    expect(generateReply).not.toHaveBeenCalled();
  });
  it('blocks suggested replies without credits', async () => {
    hasCredits = false;
    await request(app.getHttpServer())
      .post(`/messages/${conversationId}/suggested-reply`)
      .send({})
      .expect(402);
    expect(generateReply).not.toHaveBeenCalled();
    expect(db.socialMessage.findMany).not.toHaveBeenCalled();
  });
});

import { BrandAccessService } from '@api/authorization/brand-access/brand-access.service';
