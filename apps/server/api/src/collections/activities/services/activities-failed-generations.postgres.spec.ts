import { randomUUID } from 'node:crypto';
import { ActivitiesService } from '@api/collections/activities/services/activities.service';
import { standaloneRows } from '@api/collections/activities/utils/folded-rows.util';
import { IngredientsService } from '@api/collections/ingredients/services/ingredients.service';
import { ActivityUpdateService } from '@api/endpoints/webhooks/services/activity-update.service';
import { ActivityRecorderService } from '@api/services/activity-recording/activity-recorder.service';
import { FailedGenerationService } from '@api/shared/services/failed-generation/failed-generation.service';
import {
  ActivityKey,
  ActivitySource,
  IngredientCategory,
  IngredientStatus,
} from '@genfeedai/contracts';
import { PrismaClient } from '@genfeedai/prisma';
import { createMockLogger } from '@libs/logger/logger.mock';
import { PrismaService } from '@libs/prisma/prisma.service';
import { runWithTenantContext } from '@libs/prisma/tenant-context';
import { PrismaPg } from '@prisma/adapter-pg';
import { CronIngredientsService } from '@workers/crons/ingredients/cron.ingredients.service';

vi.unmock('@genfeedai/prisma');
vi.unmock('@prisma/adapter-pg');

// Explicit opt-in only: use an isolated migrated database, never DATABASE_URL.
const connectionString = process.env.BILLING_ACCOUNT_SCOPE_TEST_DATABASE_URL;

const { AVATAR, IMAGE, VIDEO } = IngredientCategory;
const TRANSFORMS = [
  [
    'image upscale',
    IMAGE,
    ActivityKey.IMAGE_UPSCALE_PROCESSING,
    ActivityKey.IMAGE_UPSCALE_FAILED,
    ActivityKey.IMAGE_FAILED,
  ],
  [
    'image reframe',
    IMAGE,
    ActivityKey.IMAGE_REFRAME_PROCESSING,
    ActivityKey.IMAGE_REFRAME_FAILED,
    ActivityKey.IMAGE_FAILED,
  ],
  [
    'video upscale',
    VIDEO,
    ActivityKey.VIDEO_UPSCALE_PROCESSING,
    ActivityKey.VIDEO_UPSCALE_FAILED,
    ActivityKey.VIDEO_FAILED,
  ],
  [
    'video reframe',
    VIDEO,
    ActivityKey.VIDEO_REFRAME_PROCESSING,
    ActivityKey.VIDEO_REFRAME_FAILED,
    ActivityKey.VIDEO_FAILED,
  ],
] as const;
const GENERATIONS = [
  ...TRANSFORMS,
  [
    'avatar video',
    AVATAR,
    ActivityKey.VIDEO_PROCESSING,
    ActivityKey.VIDEO_FAILED,
    ActivityKey.VIDEO_FAILED,
  ],
] as const;

/**
 * Real Postgres: one failed generation is one failed row in the feed, however
 * it failed, and tells the person who started it once.
 */
describe.skipIf(!connectionString)('failed generations on PostgreSQL', () => {
  const db = new PrismaClient({
    adapter: new PrismaPg({ connectionString: connectionString ?? '' }),
  });
  const logger = createMockLogger();
  const silent = new Proxy(
    {},
    { get: (_, name) => (name === 'then' ? undefined : async () => undefined) },
  ) as never;

  let prisma: PrismaService;
  let activities: ActivitiesService;
  let recorder: ActivityRecorderService;
  let ingredients: IngredientsService;
  let userId: string;
  let organizationId: string;

  beforeAll(() => {
    prisma = new PrismaService({
      get: (key: string) =>
        key === 'DATABASE_URL' ? connectionString : undefined,
      mediaUrlConfig: { cdnUrl: 'https://cdn.test' },
    } as never);
    activities = new ActivitiesService(prisma, logger);
    recorder = new ActivityRecorderService(prisma, silent, silent, logger);
    ingredients = new IngredientsService(prisma, logger, {
      get: () => undefined,
    } as never);
  });

  beforeEach(async () => {
    const suffix = randomUUID();
    userId = `fg-user-${suffix}`;
    organizationId = `fg-org-${suffix}`;
    await db.user.create({ data: { handle: userId, id: userId } });
    await db.organization.create({
      data: {
        id: organizationId,
        label: organizationId,
        slug: organizationId,
        userId,
      },
    });
  });

  afterEach(async () => {
    const where = { organizationId };
    await db.notificationEvent.deleteMany({ where });
    await db.activity.deleteMany({ where });
    await db.ingredient.deleteMany({ where });
    await db.organizationSetting.deleteMany({ where });
    await db.organization.deleteMany({ where: { id: organizationId } });
    await db.user.deleteMany({ where: { id: userId } });
  });

  afterAll(async () => {
    await db.$disconnect();
    await prisma?.$disconnect();
  });

  /** A generation that started 45 minutes ago, with its row in the feed. */
  async function start(
    category: IngredientCategory,
    key: ActivityKey,
    status = IngredientStatus.PROCESSING,
  ) {
    const { id: ingredientId } = await db.ingredient.create({
      data: {
        category,
        createdAt: new Date(Date.now() - 45 * 60_000),
        organizationId,
        status,
        userId,
      },
    });
    const row = await recorder.record({
      entityId: ingredientId,
      entityModel: 'Ingredient',
      key,
      organizationId,
      source: ActivitySource.SCRIPT,
      userId,
      value: JSON.stringify({ ingredientId, type: 'transformation' }),
    });
    return { ingredientId, rowId: row.id };
  }

  /** The second row that failures used to add next to the original one. */
  const addSecondFailure = (ingredientId: string, key: ActivityKey) =>
    db.activity.create({
      data: {
        action: key,
        data: { key, value: JSON.stringify({ ingredientId }) },
        entityId: ingredientId,
        entityModel: 'Ingredient',
        organizationId,
        userId,
      },
    });

  const sweep = () =>
    new CronIngredientsService(
      activities,
      recorder,
      ingredients,
      silent,
      silent,
      silent,
      {
        acquireLock: async () => true,
        releaseLock: async () => undefined,
      } as never,
      logger,
      silent,
      silent,
      silent,
      silent,
      prisma,
      silent,
    ).checkStuckProcessingIngredients();

  const failBeforeDispatch = (ingredientId: string, key: ActivityKey) =>
    new FailedGenerationService(
      activities,
      recorder,
      silent,
    ).handleFailedGeneration(ingredients, {
      activityMetadata: {
        key,
        organizationId,
        source: ActivitySource.SCRIPT,
        userId,
        value: JSON.stringify({ ingredientId }),
      },
      ingredientId,
      organizationId,
      websocketMessage: 'Provider failed',
      websocketUrl: `/x/${ingredientId}`,
    });

  const failByProvider = async (
    ingredientId: string,
    category: IngredientCategory,
  ) => {
    await db.ingredient.updateMany({
      data: { status: IngredientStatus.FAILED },
      where: { id: ingredientId, organizationId },
    });
    await new ActivityUpdateService(
      activities,
      recorder,
      silent,
    ).updateFailureActivity({
      category,
      dbUserId: userId,
      errorMessage: 'Provider failed',
      ingredientId,
      organizationId,
      userId,
    });
  };

  const where = () => ({
    AND: [standaloneRows({ isDeleted: false })],
    isDeleted: false,
    organizationId,
  });
  const list = async () => {
    const { docs, totalDocs } = await runWithTenantContext(
      { organizationId },
      () =>
        activities.findAll(
          { orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], where: where() },
          { limit: 10, page: 1 },
        ),
    );
    return { rows: docs.map(({ id, key }) => ({ id, key })), totalDocs };
  };
  const unread = () =>
    runWithTenantContext({ organizationId }, () =>
      activities.countUnread(where()),
    );
  const stored = () =>
    db.activity.findMany({
      select: { action: true, id: true },
      where: { organizationId },
    });
  const alerts = () =>
    db.notificationEvent.count({ where: { organizationId } });

  describe.each(GENERATIONS)(
    '%s',
    (_name, category, processing, failed, plainFailure) => {
      it.each([
        ['times out', () => sweep()],
        [
          'fails before the provider accepts it',
          (id: string) => failBeforeDispatch(id, plainFailure),
        ],
        ['fails at the provider', (id: string) => failByProvider(id, category)],
      ])('closes its own row when it %s', async (_case, fail) => {
        const { ingredientId, rowId } = await start(category, processing);

        await fail(ingredientId);

        expect(await stored()).toEqual([{ action: failed, id: rowId }]);
        expect(await list()).toEqual({
          rows: [{ id: rowId, key: failed }],
          totalDocs: 1,
        });
        expect(await alerts()).toBe(1);
      });

      it('stays one row and one alert when the provider fails it after the timeout', async () => {
        const { ingredientId, rowId } = await start(category, processing);

        await sweep();
        await failBeforeDispatch(ingredientId, plainFailure);

        expect(await stored()).toEqual([{ action: failed, id: rowId }]);
        expect(await alerts()).toBe(1);
      });
    },
  );

  describe.each(TRANSFORMS)(
    'an old %s that failed',
    (_name, category, processing, failed, plainFailure) => {
      it('shows as failed without a stored change or an alert', async () => {
        const { rowId } = await start(
          category,
          processing,
          IngredientStatus.FAILED,
        );

        expect((await list()).rows).toEqual([{ id: rowId, key: failed }]);
        expect(await stored()).toEqual([{ action: processing, id: rowId }]);
        expect(await alerts()).toBe(0);
      });

      it('shows once when it already has a second failed row', async () => {
        const { ingredientId, rowId } = await start(
          category,
          processing,
          IngredientStatus.FAILED,
        );
        await addSecondFailure(ingredientId, plainFailure);

        expect(await list()).toEqual({
          rows: [{ id: rowId, key: failed }],
          totalDocs: 1,
        });
        expect(await unread()).toBe(1);
      });
    },
  );

  it('keeps a running upscale and an ordinary failure as they are', async () => {
    const upscale = await start(IMAGE, ActivityKey.IMAGE_UPSCALE_PROCESSING);
    const image = await start(
      IMAGE,
      ActivityKey.IMAGE_FAILED,
      IngredientStatus.FAILED,
    );

    expect((await list()).rows).toEqual([
      { id: image.rowId, key: ActivityKey.IMAGE_FAILED },
      { id: upscale.rowId, key: ActivityKey.IMAGE_UPSCALE_PROCESSING },
    ]);
    expect(await unread()).toBe(2);
  });
});
