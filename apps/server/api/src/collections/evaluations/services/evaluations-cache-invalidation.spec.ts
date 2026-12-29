import 'reflect-metadata';
import type { ArticlesService } from '@api/collections/articles/services/articles.service';
import { CreditsUtilsService } from '@api/collections/credits/services/credits.utils.service';
import {
  BRAND,
  createCreditsWorld,
  MEMBER,
  NOW,
  ORG,
} from '@api/collections/credits/services/credits.world.testing';
import { EvaluationsModule } from '@api/collections/evaluations/evaluations.module';
import { EvaluationsService } from '@api/collections/evaluations/services/evaluations.service';
import { EvaluationsOperationsService } from '@api/collections/evaluations/services/evaluations-operations.service';
import type { ImagesService } from '@api/collections/images/services/images.service';
import type { PostsService } from '@api/collections/posts/services/posts.service';
import type { VideosService } from '@api/collections/videos/services/videos.service';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { TextGenerationCreditsService } from '@api/services/byok/text-generation-credits.service';
import { CacheModule } from '@api/services/cache/cache.module';
import { CacheService } from '@api/services/cache/cache.service';
import { CacheClientService } from '@api/services/cache/cache-client.service';
import { NotificationsPublisherService } from '@api/services/notifications/publisher/notifications-publisher.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import type { Row } from '@api/shared/testing/in-memory-tables';
import {
  EvaluationType,
  IngredientCategory,
  Status,
} from '@genfeedai/contracts';
import { createMockLogger } from '@libs/logger/logger.mock';
import { LoggerService } from '@libs/logger/logger.service';
import { Global, Module, type Type } from '@nestjs/common';
import { Test } from '@nestjs/testing';

vi.unmock('@genfeedai/prisma');

type Kind = 'article' | 'image' | 'video';

/**
 * A wallet of 100 credits and a judge that costs 2. The wallet, the ledger and
 * the evaluations are stored; the judge, the cache and the websocket are fakes.
 */
function createWorld({ withCache = true } = {}) {
  const credits = createCreditsWorld();
  /** What happened, in order. */
  const trace: string[] = [];
  /** The cache tags dropped, oldest first. */
  const dropped: string[][] = [];
  const events: Row[] = [];
  const cache = {
    answer: async (): Promise<void> => {},
    invalidateByTags: async (tags: string[]) => {
      dropped.push(tags);
      trace.push('cache');
      await cache.answer();
    },
  };
  const judge = { failure: null as Error | null, runs: 0 };
  const evaluate = async (
    _content: unknown,
    _context: unknown,
    _organizationId: string,
    charge: (amount: number) => void,
  ) => {
    judge.runs += 1;
    trace.push('judge');
    if (judge.failure) throw judge.failure;
    charge(2);
    return { overallScore: 80, scores: { engagement: { overall: 80 } } };
  };
  /** Set to make the next write of an evaluation fail. */
  const storage = { createError: '', updateError: '' };
  credits.world.onQuery = (statement, args) => {
    const data = args.data as Row | undefined;
    if (statement === 'evaluation.create') {
      if (storage.createError) throw new Error(storage.createError);
      trace.push('write');
    }
    if (statement === 'evaluation.update') {
      const { updateError } = storage;
      storage.updateError = '';
      if (updateError) throw new Error(updateError);
      trace.push(`update:${(data?.data as Row | undefined)?.status ?? 'row'}`);
    }
    if (statement === 'creditTransaction.create')
      trace.push(`ledger:${data?.category}`);
  };
  const content = {
    brandId: BRAND,
    category: 'text',
    content: 'Saved article',
    description: 'Saved post',
    id: 'content-1',
    label: 'Saved',
    s3Key: 'fixture',
  };
  const contents = {
    findOne: async () => content,
    findOneSelect: async () => content,
    getChildren: async () => [],
  };
  const service = new EvaluationsService(
    credits.prisma,
    credits.logger,
    {
      evaluateArticle: evaluate,
      evaluateImage: evaluate,
      evaluatePost: evaluate,
      evaluateVideo: evaluate,
    } as unknown as EvaluationsOperationsService,
    credits.service,
    {
      emit: async (_path: string, event: Row) => {
        events.push(event);
        trace.push(`event:${event.status}`);
      },
    } as unknown as NotificationsPublisherService,
    {
      resolveDispatch: async () => undefined,
    } as unknown as TextGenerationCreditsService,
    contents as unknown as ImagesService,
    contents as unknown as VideosService,
    contents as unknown as ArticlesService,
    contents as unknown as PostsService,
    undefined,
    undefined,
    withCache ? (cache as unknown as CacheService) : undefined,
  );
  const evaluations = () => credits.rows('evaluation');
  return {
    cache,
    credits,
    dropped,
    evaluate: (type: Kind | 'post') =>
      service.evaluateContent(
        type === 'image'
          ? IngredientCategory.IMAGE
          : type === 'video'
            ? IngredientCategory.VIDEO
            : type,
        'content-1',
        EvaluationType.PRE_PUBLICATION,
        ORG,
        MEMBER,
        BRAND,
      ),
    evaluations,
    events,
    judge,
    seedEvaluation: (values: Row = {}) =>
      credits.seed('evaluation', {
        contentId: 'content-1',
        contentType: 'post',
        data: {
          scores: { engagement: { overall: 80 } },
          status: Status.COMPLETED,
        },
        id: 'evaluation-1',
        organizationId: ORG,
        userId: MEMBER,
        ...values,
      }),
    service,
    storage,
    trace,
  };
}

const offline = async (): Promise<void> => {
  throw new Error('cache offline');
};

/** Lets the background evaluation of a post run to its event. */
const settled = (world: ReturnType<typeof createWorld>) =>
  vi.waitFor(() => expect(world.events).toHaveLength(1));

/** The ledger rows written, leaving out the wallet's own seed. */
const charges = (world: ReturnType<typeof createWorld>) =>
  world.credits.rows('creditTransaction').map((row) => row.amount);

const KINDS = [
  ['image', ['images', 'ingredients']],
  ['video', ['videos', 'ingredients']],
  ['article', ['articles']],
] as const;

describe('Evaluations: cached content reads (#4616)', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it.each(KINDS)(
    'drops the %s reads once the evaluation is stored, before billing it',
    async (type, tags) => {
      const world = createWorld();

      const evaluation = await world.evaluate(type);

      expect(world.dropped).toEqual([tags]);
      expect(world.trace.slice(0, 3)).toEqual(['judge', 'write', 'cache']);
      expect(world.trace[3]).toMatch(/^ledger:/);
      expect(evaluation.data).toMatchObject({ status: Status.COMPLETED });
      expect(world.evaluations()).toHaveLength(1);
      expect(world.credits.wallet.balance).toBe(98);
    },
  );

  it.each(KINDS)(
    'completes and bills the %s evaluation once when the cache is down',
    async (type) => {
      const world = createWorld();
      world.cache.answer = offline;

      const evaluation = await world.evaluate(type);

      expect(evaluation.data).toMatchObject({ status: Status.COMPLETED });
      expect(world.judge.runs).toBe(1);
      expect(world.credits.wallet).toMatchObject({
        balance: 98,
        heldAmount: 0,
      });
      expect(world.credits.logged).toContainEqual([
        'Failed to invalidate persisted evaluation content reads',
        expect.objectContaining({
          contentId: 'content-1',
          evaluationId: evaluation.id,
          organizationId: ORG,
        }),
      ]);
    },
  );

  it('drops nothing and bills nothing when the evaluation cannot be stored', async () => {
    const world = createWorld();
    world.storage.createError = 'write failed';

    await expect(world.evaluate('video')).rejects.toThrow('write failed');

    expect(world.dropped).toEqual([]);
    expect(charges(world)).toEqual([]);
    expect(world.credits.wallet).toMatchObject({
      balance: 100,
      heldAmount: 0,
    });
  });

  it('works without a cache', async () => {
    const world = createWorld({ withCache: false });

    await expect(world.evaluate('video')).resolves.toMatchObject({
      data: { status: Status.COMPLETED },
    });
  });

  describe('a post, evaluated in the background', () => {
    it('drops the reads when processing starts and again when it completes, cache down or not', async () => {
      const world = createWorld();
      world.cache.answer = offline;

      const evaluation = await world.evaluate('post');

      expect(evaluation.data).toMatchObject({ status: Status.PROCESSING });
      await settled(world);
      expect(world.dropped).toEqual([['posts'], ['posts']]);
      expect(world.events[0]).toMatchObject({ status: Status.COMPLETED });
      expect(world.evaluations()[0]?.data).toMatchObject({
        status: Status.COMPLETED,
      });
      expect(world.judge.runs).toBe(1);
      expect(world.credits.wallet.balance).toBe(98);
    });

    it('refunds the charge once when the result cannot be stored', async () => {
      const world = createWorld();
      world.cache.answer = offline;
      world.storage.updateError = 'completion write failed';

      await world.evaluate('post');
      await settled(world);

      expect(world.events).toEqual([
        { error: 'completion write failed', status: Status.FAILED },
      ]);
      expect(world.evaluations()[0]?.data).toMatchObject({
        status: Status.FAILED,
      });
      expect(world.judge.runs).toBe(1);
      // The charge of 2 and the one refund of it.
      expect(
        charges(world).reduce<number>((sum, amount) => sum + Number(amount), 0),
      ).toBe(4);
      expect(world.credits.wallet).toMatchObject({
        balance: 100,
        heldAmount: 0,
      });
      expect(world.dropped).toHaveLength(2);
    });

    it('does not start judging until the processing reads are dropped', async () => {
      const world = createWorld();
      let release = () => {};
      world.cache.answer = () =>
        new Promise<void>((resolve) => {
          release = resolve;
        });

      const pending = world.evaluate('post');
      await vi.waitFor(() => expect(world.dropped).toHaveLength(1));
      await new Promise((resolve) => setImmediate(resolve));

      expect(world.judge.runs).toBe(0);
      expect(world.events).toEqual([]);
      world.cache.answer = async () => {};
      release();
      await pending;
      await settled(world);
      expect(world.judge.runs).toBe(1);
    });

    it.each([Status.COMPLETED, Status.FAILED])(
      'announces %s only after the reads are dropped',
      async (status) => {
        const world = createWorld();
        if (status === Status.FAILED)
          world.judge.failure = new Error('provider failure');
        let fail = () => {};
        world.cache.answer = async () => {
          if (world.dropped.length < 2) return;
          await new Promise<void>((_resolve, reject) => {
            fail = () => reject(new Error('cache offline'));
          });
        };

        await world.evaluate('post');
        await vi.waitFor(() => expect(world.dropped).toHaveLength(2));
        await new Promise((resolve) => setImmediate(resolve));

        expect(world.events).toEqual([]);
        expect(world.evaluations()[0]?.data).toMatchObject({ status });
        fail();
        await settled(world);
        expect(world.events[0]).toMatchObject({ status });
        expect(world.judge.runs).toBe(1);
        expect(world.credits.wallet.balance).toBe(
          status === Status.COMPLETED ? 98 : 100,
        );
      },
    );
  });

  describe('later changes to an evaluation', () => {
    it.each([
      ['post', ['posts']],
      ['article', ['articles']],
      [IngredientCategory.VIDEO, ['videos', 'ingredients']],
      [IngredientCategory.IMAGE, ['images', 'ingredients']],
    ] as const)('drops the %s reads on a patch', async (contentType, tags) => {
      const world = createWorld();
      world.seedEvaluation({ contentType });

      await expect(
        world.service.patch('evaluation-1', { isDeleted: true }),
      ).resolves.toMatchObject({ isDeleted: true });

      expect(world.dropped).toEqual([[...tags]]);
      expect(world.evaluations()[0]).toMatchObject({ isDeleted: true });
    });

    it('drops nothing for an invalid or failed patch, or unknown content', async () => {
      const world = createWorld();
      world.seedEvaluation({ contentType: 'unsupported' });

      await expect(world.service.patch('', {})).rejects.toThrow();
      await expect(
        world.service.patch('evaluation-1', null as never),
      ).rejects.toThrow();
      await expect(world.service.patch('missing', {})).rejects.toThrow();
      await world.service.patch('evaluation-1', { isDeleted: true });

      expect(world.dropped).toEqual([]);
    });

    const changes = [
      [
        'reviewer feedback',
        (world: ReturnType<typeof createWorld>) =>
          world.service.recordReviewerFeedback('evaluation-1', ORG, MEMBER, {
            comment: 'Saved observation',
          }),
      ],
      [
        'publication performance',
        (world: ReturnType<typeof createWorld>) =>
          world.service.syncPostPublicationPerformance('evaluation-1', ORG, {
            likes: 5,
            views: 100,
          }),
      ],
    ] as const;

    it.each(changes)(
      'drops the reads after storing %s, and keeps it when the cache is down',
      async (_name, change) => {
        const world = createWorld();
        world.seedEvaluation();
        world.cache.answer = offline;

        const result = await change(world);

        expect(result.id).toBe('evaluation-1');
        expect(result.data).toEqual(world.evaluations()[0]?.data);
        expect(world.trace).toEqual([`update:${Status.COMPLETED}`, 'cache']);
        expect(world.dropped).toEqual([['posts']]);
        expect(charges(world)).toEqual([]);
      },
    );
  });

  it('gets the real cache service through the evaluations module', async () => {
    const dependencies = [
      { provide: PrismaService, useValue: {} },
      { provide: LoggerService, useValue: createMockLogger() },
      { provide: CreditsUtilsService, useValue: {} },
      { provide: NotificationsPublisherService, useValue: {} },
      { provide: TextGenerationCreditsService, useValue: {} },
    ];
    @Global()
    @Module({
      exports: dependencies.map((provider) => provider.provide),
      providers: dependencies,
    })
    class IsolatedDependencies {}
    @Module({})
    class EmptyDependency {}
    const imports = Reflect.getMetadata('imports', EvaluationsModule) as Type[];
    expect(imports).toContain(CacheModule);
    let builder = Test.createTestingModule({
      imports: [IsolatedDependencies, EvaluationsModule],
    });
    for (const imported of imports)
      if (imported !== CacheModule)
        builder = builder.overrideModule(imported).useModule(EmptyDependency);
    const module = await builder
      .overrideProvider(EvaluationsOperationsService)
      .useValue({})
      .overrideProvider(CacheClientService)
      .useValue({ instance: { status: 'wait' } })
      .overrideGuard(RolesGuard)
      .useValue({ canActivate: () => true })
      .compile();
    try {
      const service = module.get(EvaluationsService);
      expect(Reflect.get(service, 'evaluationReadCache')).toBe(
        module.get(CacheService),
      );
      expect(Reflect.get(service, 'cacheService')).toBeUndefined();
    } finally {
      await module.close();
    }
  });
});
