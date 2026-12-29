import { once } from 'node:events';
import { type AddressInfo, connect } from 'node:net';
import { ApiKeysService } from '@api/collections/api-keys/services/api-keys.service';
import { ArticlesOperationsController } from '@api/collections/articles/controllers/operations/articles-operations.controller';
import { ArticleGenerationActivityService } from '@api/collections/articles/services/article-generation-activity.service';
import { ArticleGenerationCreditsService } from '@api/collections/articles/services/article-generation-credits.service';
import { ArticlesService } from '@api/collections/articles/services/articles.service';
import { BrandsService } from '@api/collections/brands/services/brands.service';
import { CreditsUtilsService } from '@api/collections/credits/services/credits.utils.service';
import {
  BRAND,
  MEMBER,
  NOW,
  ORG,
} from '@api/collections/credits/services/credits.world.testing';
import {
  createGenerationBillingWorld,
  type GenerationBillingWorld,
} from '@api/collections/credits/services/generation-billing.world.testing';
import { GenerationQuoteGroupService } from '@api/collections/credits/services/generation-quote-group.service';
import { MembersService } from '@api/collections/members/services/members.service';
import { ModelCreditQuoteService } from '@api/collections/models/services/model-credit-quote.service';
import { ModelsService } from '@api/collections/models/services/models.service';
import { OrganizationSettingsService } from '@api/collections/organization-settings/services/organization-settings.service';
import { PlatformSettingsService } from '@api/collections/platform-settings/services/platform-settings.service';
import { CreditsGuard } from '@api/helpers/guards/credits/credits.guard';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { TimeoutInterceptor } from '@api/interceptors/timeout.interceptor';
import { CreditDeductionQueueService } from '@api/queues/credit-deduction/credit-deduction-queue.service';
import { ActivityRecorderService } from '@api/services/activity-recording/activity-recorder.service';
import { ByokService } from '@api/services/byok/byok.service';
import { TextGenerationCreditsService } from '@api/services/byok/text-generation-credits.service';
import { NotificationsPublisherService } from '@api/services/notifications/publisher/notifications-publisher.service';
import { testTextTaskModel } from '@api/services/text-task-model/text-task-model.fixture';
import { TextTaskModelService } from '@api/services/text-task-model/text-task-model.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { GenerationKindAccessService } from '@api/shared/services/generation-kind-access/generation-kind-access.service';
import { generationKindsWithOff } from '@api/shared/services/generation-kind-access/generation-kind-access.testing';
import {
  ActivityKey,
  CreditTransactionCategory,
  ModelCategory,
} from '@genfeedai/contracts';
import type { CreditDeductionJobData } from '@genfeedai/contracts/queue';
import { LoggerService } from '@libs/logger/logger.service';
import type { INestApplication } from '@nestjs/common';
import { APP_GUARD, Reflector } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { CreditDeductionProcessor } from '@workers/processors/api/queues/credit-deduction/credit-deduction.processor';
import type { Job } from 'bullmq';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const ROUTE_LIMIT_MS = 290_000;
/** What the text models of the run cost. */
const BILLED = 7;

interface ArticleRun {
  finish: () => void;
  stop: (reason: string) => void;
}

/**
 * The article route over HTTP with its real guard, interceptors, queue service,
 * charge worker and ledger. Only the text generation itself is a fake, so a
 * test decides when it ends and how.
 */
describe('the charge of an article generation', () => {
  let app: INestApplication;
  let world: GenerationBillingWorld;
  let processor: CreditDeductionProcessor;
  let runs: ArticleRun[];
  let port: number;
  /** The run's activity entry, and whether it still takes writes. */
  let entry: Record<string, unknown>;
  let isActivityBroken: boolean;

  beforeEach(async () => {
    // The request limit is an interval; sockets keep their own real timers.
    vi.useFakeTimers({
      now: NOW,
      toFake: ['Date', 'setInterval', 'clearInterval'],
    });
    world = createGenerationBillingWorld();
    runs = [];
    entry = {};
    isActivityBroken = false;

    const module = await Test.createTestingModule({
      controllers: [ArticlesOperationsController],
      providers: [
        ArticleGenerationActivityService,
        ArticleGenerationCreditsService,
        CreditsGuard,
        TextGenerationCreditsService,
        {
          provide: CreditDeductionQueueService,
          useFactory: () => world.queue,
        },
        {
          provide: GenerationQuoteGroupService,
          useFactory: () => world.quoteGroups,
        },
        { provide: CreditsUtilsService, useFactory: () => world.service },
        { provide: LoggerService, useFactory: () => world.logger },
        {
          provide: GenerationKindAccessService,
          useValue: generationKindsWithOff(),
        },
        { provide: PrismaService, useFactory: () => world.prisma },
        { provide: TextTaskModelService, useValue: testTextTaskModel() },
        { provide: ApiKeysService, useValue: {} },
        { provide: MembersService, useValue: {} },
        { provide: ModelCreditQuoteService, useValue: {} },
        { provide: PlatformSettingsService, useValue: {} },
        { provide: ByokService, useValue: { resolveApiKey: async () => null } },
        {
          provide: ActivityRecorderService,
          useValue: {
            record: async (input: object) => {
              if (isActivityBroken) throw new Error('database is away');
              return Object.assign({ id: 'activity-1' }, input);
            },
            update: async (_ref: unknown, input: object) =>
              Object.assign(entry, input),
          },
        },
        {
          provide: ArticlesService,
          useValue: {
            generateArticles: () =>
              new Promise((resolve, reject) => {
                runs.push({
                  finish: () =>
                    resolve({
                      articles: [
                        { id: 'article-1', label: 'First' },
                        { id: 'article-2', label: 'Second' },
                      ],
                      billedCredits: BILLED,
                    }),
                  stop: (reason) => reject(new Error(reason)),
                });
              }),
            resolveArticleCycleModelConfig: async () => ({
              generationModel: 'test/text',
            }),
          },
        },
        {
          provide: BrandsService,
          useValue: { findOne: async () => ({ id: BRAND }) },
        },
        {
          provide: ModelsService,
          useValue: {
            findOne: async () => ({
              category: ModelCategory.TEXT,
              cost: 1,
              key: 'test/text',
            }),
          },
        },
        {
          provide: NotificationsPublisherService,
          useValue: { publishBackgroundTaskUpdate: async () => undefined },
        },
        {
          provide: OrganizationSettingsService,
          useValue: {
            ensureForOrganization: async () => ({
              isGenerateArticlesEnabled: true,
            }),
          },
        },
        {
          provide: APP_GUARD,
          useValue: {
            canActivate: (context: {
              switchToHttp: () => { getRequest: () => { user?: unknown } };
            }) => {
              context.switchToHttp().getRequest().user = {
                brandId: BRAND,
                id: MEMBER,
                organizationId: ORG,
                userId: MEMBER,
              };
              return true;
            },
          },
        },
      ],
    })
      .overrideGuard(RolesGuard)
      .useValue({ canActivate: () => true })
      .compile();

    app = module.createNestApplication({ logger: false });
    app.useGlobalInterceptors(new TimeoutInterceptor(app.get(Reflector)));
    await app.listen(0, '127.0.0.1');
    port = (app.getHttpServer().address() as AddressInfo).port;

    processor = new CreditDeductionProcessor(
      world.service,
      {} as never,
      {} as never,
      {} as never,
      world.logger,
      world.prisma as never,
      { resolve: async () => ({ threshold: null }) } as never,
      {} as never,
    );
  });

  afterEach(async () => {
    app.getHttpServer().closeAllConnections();
    await app.close();
    vi.useRealTimers();
  });

  const generate = () =>
    fetch(`http://127.0.0.1:${port}/articles/generations`, {
      body: JSON.stringify({ brandId: BRAND, prompt: 'Write about tea' }),
      headers: { 'content-type': 'application/json' },
      method: 'POST',
    });
  const started = (count = 1) =>
    vi.waitFor(() => expect(runs).toHaveLength(count));
  /** Lets everything that waits on the finished run go on. */
  const settled = async () => {
    for (let turn = 0; turn < 20; turn += 1)
      await new Promise((resolve) => setImmediate(resolve));
  };
  /** Works off the queue, each job twice, as a redelivery would. */
  const workOffQueue = async () => {
    for (const data of [...world.jobs, ...world.jobs])
      await processor.process({
        attemptsMade: 0,
        data,
        id: data.jobId,
        opts: { attempts: 3 },
      } as unknown as Job<CreditDeductionJobData>);
  };
  const expectOneCharge = async () => {
    await workOffQueue();
    expect(world.rows('creditTransaction')).toEqual([
      expect.objectContaining({
        amount: BILLED,
        category: CreditTransactionCategory.DEDUCT,
        organizationId: ORG,
      }),
    ]);
    expect(world.wallet).toMatchObject({
      balance: 100 - BILLED,
      heldAmount: 0,
    });
  };
  const expectNoCharge = async () => {
    await workOffQueue();
    expect(world.rows('creditTransaction')).toEqual([]);
    expect(world.wallet).toMatchObject({ balance: 100, heldAmount: 0 });
  };

  it('is taken once when the client waits for the result', async () => {
    const response = generate();
    await started();
    runs[0].finish();

    expect((await response).status).toBe(201);
    await expectOneCharge();
  });

  it('is taken once when recording a saved article fails', async () => {
    const response = generate();
    await started();
    isActivityBroken = true;
    runs[0].finish();

    expect((await response).status).toBe(201);
    await expectOneCharge();
    expect(entry).toMatchObject({
      entityId: 'article-1',
      key: ActivityKey.ARTICLE_GENERATED,
    });
  });

  it('is taken once when a failed run is tried again', async () => {
    const failed = generate();
    await started();
    runs[0].stop('Failed to generate content from AI service');
    expect((await failed).status).toBe(500);

    const retried = generate();
    await started(2);
    runs[1].finish();

    expect((await retried).status).toBe(201);
    await expectOneCharge();
  });

  it('is taken once when the run finishes after the request limit', async () => {
    const response = generate();
    await started();
    vi.advanceTimersByTime(ROUTE_LIMIT_MS);
    expect((await response).status).toBe(408);
    await expectNoCharge();

    runs[0].finish();
    await settled();

    await expectOneCharge();
  });

  it('is taken once when the client disconnects before the run finishes', async () => {
    const body = JSON.stringify({ brandId: BRAND, prompt: 'Write about tea' });
    const socket = connect(port, '127.0.0.1');
    socket.write(
      `POST /articles/generations HTTP/1.1\r\nHost: localhost\r\nContent-Type: application/json\r\nContent-Length: ${body.length}\r\n\r\n${body}`,
    );
    await started();
    const closed = once(socket, 'close');
    socket.destroy();
    await closed;
    await settled();

    runs[0].finish();
    await settled();

    await expectOneCharge();
  });

  it.each([
    ['fails', 'Failed to generate content from AI service'],
    ['is cancelled', 'Workflow execution was cancelled'],
  ])('is not taken when the run %s', async (_case, reason) => {
    const response = generate();
    await started();
    runs[0].stop(reason);

    expect((await response).status).toBe(500);
    await expectNoCharge();
  });

  it.each([
    ['fails', 'Failed to generate content from AI service'],
    ['is cancelled', 'Workflow execution was cancelled'],
  ])(
    'is not taken when the run %s after the request limit',
    async (_case, reason) => {
      const response = generate();
      await started();
      vi.advanceTimersByTime(ROUTE_LIMIT_MS);
      expect((await response).status).toBe(408);

      runs[0].stop(reason);
      await settled();

      await expectNoCharge();
    },
  );
});
