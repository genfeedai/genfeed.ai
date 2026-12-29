import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { ApiKeysService } from '@api/collections/api-keys/services/api-keys.service';
import { ArticlesOperationsController } from '@api/collections/articles/controllers/operations/articles-operations.controller';
import {
  ArticleGenerationType,
  type GenerateArticlesDto,
} from '@api/collections/articles/dto/generate-articles.dto';
import { ArticleGenerationActivityService } from '@api/collections/articles/services/article-generation-activity.service';
import { ArticleGenerationCreditsService } from '@api/collections/articles/services/article-generation-credits.service';
import { ArticlesService } from '@api/collections/articles/services/articles.service';
import { BrandsService } from '@api/collections/brands/services/brands.service';
import {
  BRAND,
  createCreditsWorld,
  MEMBER,
  ORG,
} from '@api/collections/credits/services/credits.world.testing';
import { MembersService } from '@api/collections/members/services/members.service';
import { ModelsService } from '@api/collections/models/services/models.service';
import { PersonalDefaultModelService } from '@api/collections/models/services/personal-default-model.service';
import { OrganizationSettingsService } from '@api/collections/organization-settings/services/organization-settings.service';
import { DEFAULT_MINI_TEXT_MODEL } from '@api/constants/default-mini-text-model.constant';
import { REQUEST_TIMEOUT_MS } from '@api/helpers/decorators/request-timeout/request-timeout.decorator';
import { TimeoutInterceptor } from '@api/interceptors/timeout.interceptor';
import { ActivityRecorderService } from '@api/services/activity-recording/activity-recorder.service';
import { AgentChatModelRegistryService } from '@api/services/agent-orchestrator/agent-chat-model-registry.service';
import type { ByokService } from '@api/services/byok/byok.service';
import { TextGenerationCreditsService } from '@api/services/byok/text-generation-credits.service';
import type { NotificationsPublisherService } from '@api/services/notifications/publisher/notifications-publisher.service';
import type { WorkflowNotificationQueueService } from '@api/services/notifications/workflow-notifications/workflow-notification-queue.service';
import { TextTaskModelService } from '@api/services/text-task-model/text-task-model.service';
import { GenerationKindAccessService } from '@api/shared/services/generation-kind-access/generation-kind-access.service';
import type { Row } from '@api/shared/testing/in-memory-tables';
import { ActivityKey, ModelCategory } from '@genfeedai/contracts';
import { LLM_DEFAULTS } from '@genfeedai/contracts/constants';
import { asConfigService } from '@libs/config/config.mock';
import type { ModuleRef } from '@nestjs/core';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { delay, firstValueFrom, of } from 'rxjs';

vi.unmock('@genfeedai/prisma');

const ACCOUNT_ID = 'account-id-of-the-member';
const WRITER = LLM_DEFAULTS.contentWriting;
const OWN_WRITER = 'vendor/own-writer';

const member = {
  brandId: BRAND,
  id: ACCOUNT_ID,
  organizationId: ORG,
  userId: MEMBER,
} as unknown as User;

/** An API-key call, with the brand the guard filled in on its own. */
const apiKeyCaller = {
  ...member,
  apiKeyId: 'key-1',
  brandId: 'any-brand-of-the-organization',
  isApiKey: true,
} as unknown as User;

type BrandsDependency<Index extends number> = ConstructorParameters<
  typeof BrandsService
>[Index];
type ArticlesDependency<Index extends number> = ConstructorParameters<
  typeof ArticlesService
>[Index];

/** A collaborator that no path of these routes reaches. */
const unused = <Service>(): Service => ({}) as unknown as Service;

/** A request whose charge the credits interceptor deferred. */
function deferredRequest() {
  return {
    creditsConfig: { amount: 0, deferred: true },
    originalUrl: '/api/articles',
    query: {},
  } as unknown as Request & {
    creditsConfig: {
      amount?: number;
      deferred?: boolean;
      isByokBypass?: boolean;
      maxOverdraftCredits?: number;
    };
  };
}

/**
 * The routes on the real admission, brand, model, article and activity
 * services, with a real credit wallet. The workflow runner, the organization's
 * key vault, the queue and the sockets are stand-ins.
 */
function createRoutes() {
  const credits = createCreditsWorld({
    defaults: { organizationSetting: { isGenerateArticlesEnabled: true } },
  });
  const { logger, prisma } = credits;
  for (const id of [BRAND, 'brand-2', 'key-brand', 'owner-brand']) {
    if (id !== BRAND) credits.seed('brand', { id, organizationId: ORG });
  }
  credits.seed('brand', { id: 'their-brand', organizationId: 'org-9' });
  for (const [key, category, values] of [
    [WRITER, ModelCategory.TEXT, {}],
    [DEFAULT_MINI_TEXT_MODEL, ModelCategory.TEXT, {}],
    [OWN_WRITER, ModelCategory.TEXT, {}],
    ['vendor/retired', ModelCategory.TEXT, { isLegacy: true }],
    ['vendor/disabled', ModelCategory.TEXT, { isActive: false }],
    ['vendor/painter', ModelCategory.IMAGE, {}],
  ] as const) {
    credits.seed('model', {
      category,
      cost: 10,
      isActive: true,
      isLegacy: false,
      key,
      organizationId: null,
      ...values,
    });
  }

  const workflows = {
    /** Every run that was started, oldest first. */
    runs: [] as Row[],
    answer: async (_run: Row): Promise<unknown> => ({
      articles: [{ id: 'article-1' }],
      billedCredits: 7,
    }),
  };
  const keyVault: { apiKey?: string } = {};
  const tasks: Row[] = [];

  const config = asConfigService({});
  const settings = new OrganizationSettingsService(
    prisma,
    logger,
    unused<ModuleRef>(),
    config,
  );
  const models = new ModelsService(prisma, logger);
  const textTaskModel = new TextTaskModelService(
    new AgentChatModelRegistryService(prisma, logger),
    prisma,
    new PersonalDefaultModelService(
      {
        validateModelForOrg: async () => undefined,
      } as unknown as ConstructorParameters<
        typeof PersonalDefaultModelService
      >[0],
      prisma,
    ),
  );
  const sockets = {
    publishBackgroundTaskUpdate: async (task: Row) => {
      tasks.push(task);
    },
    publishInboxUpdate: async () => undefined,
  } as unknown as NotificationsPublisherService;
  const articles = new ArticlesService(
    prisma,
    logger,
    config,
    unused<ArticlesDependency<3>>(),
    unused<ArticlesDependency<4>>(),
    unused<ArticlesDependency<5>>(),
    textTaskModel,
    undefined,
    settings,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    {
      get: () => ({
        runWorkflow: async (run: Row) => {
          workflows.runs.push(run);
          return { result: await workflows.answer(run) };
        },
      }),
    } as unknown as ModuleRef,
  );
  const controller = new ArticlesOperationsController(
    new ArticleGenerationActivityService(
      new ActivityRecorderService(
        prisma,
        {
          enqueue: async () => undefined,
        } as unknown as WorkflowNotificationQueueService,
        sockets,
        logger,
      ),
      logger,
      sockets,
    ),
    new ApiKeysService(prisma, logger, config, unused(), unused(), unused()),
    new ArticleGenerationCreditsService(
      articles,
      credits.service,
      models,
      new TextGenerationCreditsService({
        resolveApiKey: async () =>
          keyVault.apiKey ? { apiKey: keyVault.apiKey } : undefined,
      } as unknown as ByokService),
    ),
    articles,
    new BrandsService(
      prisma,
      logger,
      unused<BrandsDependency<2>>(),
      unused<BrandsDependency<3>>(),
      unused<BrandsDependency<4>>(),
      unused<BrandsDependency<5>>(),
      unused<BrandsDependency<6>>(),
      unused<BrandsDependency<7>>(),
      unused<BrandsDependency<8>>(),
      unused<BrandsDependency<9>>(),
      unused<BrandsDependency<10>>(),
      unused<BrandsDependency<11>>(),
      unused<BrandsDependency<12>>(),
      unused<BrandsDependency<13>>(),
      unused<BrandsDependency<14>>(),
    ),
    new MembersService(prisma, logger, unused()),
    models,
    new GenerationKindAccessService(prisma),
    textTaskModel,
  );

  return {
    activities: () => credits.rows('activity'),
    credits,
    generate: (
      dto: Partial<GenerateArticlesDto> = {},
      caller: User = member,
      request: Request = deferredRequest(),
    ) =>
      controller.generateArticles(
        request,
        { prompt: 'AI Technology', ...dto } as GenerateArticlesDto,
        caller,
      ),
    keyVault,
    review: (request: Request = deferredRequest()) =>
      controller.reviewArticle(
        request,
        'article-9',
        { focus: 'clarity' },
        member,
      ),
    tasks,
    workflows,
  };
}

type Routes = ReturnType<typeof createRoutes>;

const startedInput = (routes: Routes) =>
  routes.workflows.runs[0].inputValues as { brandId: string; dto: Row };

const expectNothingStarted = (routes: Routes) => {
  expect(routes.workflows.runs).toEqual([]);
  expect(routes.activities()).toEqual([]);
  expect(routes.tasks).toEqual([]);
};

describe('ArticlesOperationsController', () => {
  it.each([
    ['generation', 'generateArticles', 290_000, 67_000],
    ['review', 'reviewArticle', 120_000, 45_000],
  ] as const)(
    'lets a %s outlast the 30 second default request deadline',
    async (_name, route, budget, duration) => {
      const handler = ArticlesOperationsController.prototype[route];
      expect(Reflect.getMetadata(REQUEST_TIMEOUT_MS, handler)).toBe(budget);

      vi.useFakeTimers();
      try {
        const context = {
          getHandler: () => handler,
        } as unknown as Parameters<TimeoutInterceptor['intercept']>[0];
        const response = firstValueFrom(
          new TimeoutInterceptor(new Reflector()).intercept(context, {
            handle: () => of('finished').pipe(delay(duration)),
          }),
        );
        await vi.advanceTimersByTimeAsync(duration);
        await expect(response).resolves.toBe('finished');
      } finally {
        vi.useRealTimers();
      }
    },
  );

  describe('generating articles', () => {
    it('starts the generation for the member and reports each finished article', async () => {
      const routes = createRoutes();
      routes.workflows.answer = async () => ({
        articles: [{ id: 'article-1' }, { id: 'article-2' }],
        billedCredits: 7,
      });
      const request = deferredRequest();

      const response = await routes.generate({ count: 2 }, member, request);

      expect(routes.workflows.runs).toEqual([
        expect.objectContaining({ organizationId: ORG, userId: MEMBER }),
      ]);
      expect(startedInput(routes)).toMatchObject({
        brandId: BRAND,
        dto: { count: 2, prompt: 'AI Technology' },
      });
      expect(response.data).toMatchObject([
        { id: 'article-1' },
        { id: 'article-2' },
      ]);
      expect(request.creditsConfig).toMatchObject({
        amount: 7,
        deferred: false,
        maxOverdraftCredits: 5,
      });
      expect(routes.activities()).toEqual(
        ['article-1', 'article-2'].map((id) =>
          expect.objectContaining({
            brandId: BRAND,
            entityId: id,
            action: ActivityKey.ARTICLE_GENERATED,
            organizationId: ORG,
            userId: MEMBER,
          }),
        ),
      );
      expect(
        routes.tasks.map(({ status, userId }) => [status, userId]),
      ).toEqual([
        ['processing', ACCOUNT_ID],
        ['completed', ACCOUNT_ID],
        ['completed', ACCOUNT_ID],
      ]);
    });

    it('answers an X article request with the one article', async () => {
      const routes = createRoutes();

      const response = await routes.generate({
        type: ArticleGenerationType.X_ARTICLE,
      });

      expect(response.data).toMatchObject({ id: 'article-1' });
      expect(routes.tasks[0]).toMatchObject({ label: 'X Article Generation' });
    });

    it('records the failure and passes the error on when the workflow fails', async () => {
      const routes = createRoutes();
      routes.workflows.answer = async () => {
        throw new Error('provider is down');
      };
      const request = deferredRequest();

      await expect(routes.generate({}, member, request)).rejects.toThrow(
        'provider is down',
      );

      expect(routes.activities()).toEqual([
        expect.objectContaining({ action: ActivityKey.ARTICLE_FAILED }),
      ]);
      expect(routes.tasks.at(-1)).toMatchObject({
        error: 'provider is down',
        status: 'failed',
      });
      // The charge stays deferred, so nothing is billed.
      expect(request.creditsConfig).toMatchObject({ deferred: true });
    });

    it('generates for the brand the request names', async () => {
      const routes = createRoutes();

      await routes.generate({ brandId: 'brand-2' });

      expect(startedInput(routes).brandId).toBe('brand-2');
      expect(routes.activities()[0]).toMatchObject({ brandId: 'brand-2' });
    });

    it('runs the model the request picks', async () => {
      const routes = createRoutes();

      await routes.generate({ model: OWN_WRITER });

      expect(startedInput(routes).dto.model).toBe(OWN_WRITER);
    });

    it("runs the member's own writing model when the request picks none", async () => {
      const routes = createRoutes();
      routes.credits.seed('setting', {
        defaultCopywritingModel: OWN_WRITER,
        userId: MEMBER,
      });

      await routes.generate();

      expect(startedInput(routes).dto.model).toBe(OWN_WRITER);
    });

    it('leaves the model open when neither the request nor the member picks one', async () => {
      const routes = createRoutes();

      await routes.generate();

      expect(startedInput(routes).dto.model).toBeUndefined();
    });

    it.each([
      ['unknown', 'vendor/not-there'],
      ['retired', 'vendor/retired'],
      ['disabled', 'vendor/disabled'],
      ['not a text model', 'vendor/painter'],
    ])(
      'refuses a model that is %s before anything starts',
      async (_why, model) => {
        const routes = createRoutes();

        await expect(routes.generate({ model })).rejects.toMatchObject({
          response: {
            detail: `Unknown text model for article generation: ${model}`,
          },
          status: 400,
        });

        expectNothingStarted(routes);
      },
    );

    it('refuses while the organization has article generation switched off', async () => {
      const routes = createRoutes();
      await routes.credits.prisma.organizationSetting.update({
        data: { isGenerateArticlesEnabled: false },
        where: { organizationId: ORG },
      });

      await expect(routes.generate()).rejects.toMatchObject({
        message:
          'Article generation is turned off for this organization. An owner or admin can turn it on in Settings.',
        status: 403,
      });

      expectNothingStarted(routes);
    });

    it('refuses when the wallet cannot cover every text step', async () => {
      const routes = createRoutes();
      // Three steps of 10 credits each.
      routes.credits.wallet.balance = 29;

      await expect(routes.generate()).rejects.toMatchObject({ status: 402 });

      expectNothingStarted(routes);
    });

    it("runs on the organization's own key without needing credits", async () => {
      const routes = createRoutes();
      routes.keyVault.apiKey = 'their-key';
      routes.credits.wallet.balance = 0;
      const request = deferredRequest();

      await routes.generate({}, member, request);

      expect(request.creditsConfig.isByokBypass).toBe(true);
      expect(routes.workflows.runs).toHaveLength(1);
    });
  });

  describe('brand of an API-key caller', () => {
    const addKey = (routes: Routes, values: Row) =>
      routes.credits.seed('apiKey', {
        id: 'key-1',
        organizationId: ORG,
        userId: MEMBER,
        ...values,
      });

    it("takes the key's default brand, not the brand the guard filled in", async () => {
      const routes = createRoutes();
      addKey(routes, { defaultBrandId: 'key-brand' });

      await routes.generate({}, apiKeyCaller);

      expect(startedInput(routes).brandId).toBe('key-brand');
    });

    it("falls back to the key owner's current brand", async () => {
      const routes = createRoutes();
      addKey(routes, { defaultBrandId: null });
      routes.credits.seed('member', {
        currentBrandId: 'owner-brand',
        organizationId: ORG,
        userId: MEMBER,
      });

      await routes.generate({}, apiKeyCaller);

      expect(startedInput(routes).brandId).toBe('owner-brand');
    });

    it('refuses when neither gives a brand, without picking one of the organization', async () => {
      const routes = createRoutes();
      addKey(routes, { defaultBrandId: null });

      await expect(routes.generate({}, apiKeyCaller)).rejects.toThrow(
        'brandId is required to generate articles. Configure a default brand for this API key, or pass brandId explicitly.',
      );

      expectNothingStarted(routes);
    });

    it('answers 404 for a brand of another organization', async () => {
      const routes = createRoutes();
      addKey(routes, { defaultBrandId: null });

      await expect(
        routes.generate({ brandId: 'their-brand' }, apiKeyCaller),
      ).rejects.toMatchObject({ status: 404 });

      expectNothingStarted(routes);
    });

    it('refuses a signed-in member for whom no brand resolves', async () => {
      const routes = createRoutes();

      await expect(
        routes.generate({}, {
          ...member,
          brandId: undefined,
        } as unknown as User),
      ).rejects.toThrow('brandId is required to generate articles.');

      expectNothingStarted(routes);
    });
  });

  describe('reviewing an article', () => {
    const review = { notes: ['tighten the intro'], score: 72 };

    const createReviewRoutes = () => {
      const routes = createRoutes();
      routes.workflows.answer = async () => ({ billedCredits: 2, review });
      return routes;
    };

    it('returns the review and settles what the model billed', async () => {
      const routes = createReviewRoutes();
      const request = deferredRequest();

      await expect(routes.review(request)).resolves.toEqual(review);

      expect(routes.workflows.runs).toEqual([
        expect.objectContaining({
          inputValues: { articleId: 'article-9', focus: 'clarity' },
          organizationId: ORG,
          userId: MEMBER,
        }),
      ]);
      expect(request.creditsConfig).toMatchObject({
        amount: 2,
        deferred: false,
      });
    });

    it('refuses when the wallet cannot cover the review', async () => {
      const routes = createReviewRoutes();
      routes.credits.wallet.balance = 9;

      await expect(routes.review()).rejects.toMatchObject({ status: 402 });

      expect(routes.workflows.runs).toEqual([]);
    });

    it("hands the organization's key to the review and skips the credit floor", async () => {
      const routes = createReviewRoutes();
      routes.keyVault.apiKey = 'their-key';
      routes.credits.wallet.balance = 0;
      const request = deferredRequest();

      await routes.review(request);

      expect(JSON.stringify(routes.workflows.runs[0].runtimeContext)).toContain(
        'their-key',
      );
      expect(request.creditsConfig).toMatchObject({
        amount: 2,
        deferred: false,
        isByokBypass: true,
      });
    });
  });
});
