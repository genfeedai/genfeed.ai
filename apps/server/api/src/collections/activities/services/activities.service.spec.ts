import { ActivitiesService } from '@api/collections/activities/services/activities.service';
import {
  at,
  charge,
  chargeRow,
  generationRow,
  paidFor,
  type Row,
  table,
  video,
} from '@api/collections/activities/utils/activity-feed.fixture';
import { GENERATION_INGREDIENT_SELECT } from '@api/collections/activities/utils/generation-ingredient.select';
import { expectCloudGuardPasses } from '@api/shared/testing/cloud-guard-assertions';
import {
  ActionOrigin,
  ActivityKey,
  ActivitySource,
  ChargeOutputState,
  CreditTransactionCategory,
  IngredientCategory,
  IngredientStatus,
} from '@genfeedai/contracts';
import {
  getTenantContext,
  runWithTenantContext,
} from '@libs/prisma/tenant-context';

/** A client whose transactions run on the same tables. */
function withTransaction<T extends object>(tables: T) {
  const client = {
    ...tables,
    $executeRaw: async () => 0,
    $transaction: async (work: (tx: unknown) => unknown) => await work(client),
  };
  return client;
}

describe('ActivitiesService action origin', () => {
  const logger = {
    debug: vi.fn(),
    error: vi.fn(),
    warn: vi.fn(),
  };

  function makeService() {
    const activity = {
      findFirst: vi.fn(),
      findMany: vi.fn().mockResolvedValue([]),
      update: vi.fn(),
    };
    return {
      activity,
      service: new ActivitiesService(
        withTransaction({ activity }) as never,
        logger as never,
      ),
    };
  }

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('exposes legacy records with explicit unknown origin', async () => {
    const { activity, service } = makeService();
    activity.findFirst.mockResolvedValue({
      action: ActivityKey.POST_PUBLISHED,
      createdAt: new Date(),
      data: {
        source: ActivitySource.POST,
        value: 'Published to x: https://x.com/1',
      },
      id: 'activity-legacy',
      isDeleted: false,
      updatedAt: new Date(),
    });

    const activityRecord = await service.findOne({ id: 'activity-legacy' });

    expect(activityRecord).toMatchObject({
      actorUserId: null,
      apiKeyId: null,
      // Promote Prisma action/data into the wire-facing key/value/source fields.
      isRead: false,
      key: ActivityKey.POST_PUBLISHED,
      origin: ActionOrigin.UNKNOWN,
      source: ActivitySource.POST,
      value: 'Published to x: https://x.com/1',
    });
  });

  it('preserves the original provenance on idempotent activity updates', async () => {
    const { activity, service } = makeService();
    activity.findFirst.mockResolvedValue({
      action: ActivityKey.IMAGE_GENERATED,
      data: {
        actorUserId: 'user-1',
        apiKeyId: 'key-1',
        origin: ActionOrigin.MCP,
      },
      id: 'activity-1',
      isDeleted: false,
    });
    activity.update.mockImplementation(
      async ({ data }: { data: Record<string, unknown> }) => ({
        id: 'activity-1',
        ...data,
      }),
    );

    await service.patch('activity-1', { isRead: true });

    expect(activity.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          data: expect.objectContaining({
            actorUserId: 'user-1',
            apiKeyId: 'key-1',
            isRead: true,
            origin: ActionOrigin.MCP,
          }),
        }),
      }),
    );
  });
});

describe('ActivitiesService tenant-scoped patch', () => {
  it('resolves the patch pre-read under the request tenant', async () => {
    const activity = {
      findFirst: vi.fn(),
      findMany: vi.fn().mockResolvedValue([]),
      update: vi.fn(),
    };
    const row = {
      action: ActivityKey.POST_PUBLISHED,
      createdAt: new Date(),
      data: {},
      id: 'activity-1',
      isDeleted: false,
      organizationId: 'org-1',
      updatedAt: new Date(),
    };
    activity.findFirst.mockResolvedValue(row);
    activity.update.mockResolvedValue(row);
    const service = new ActivitiesService(
      withTransaction({ activity }) as never,
      { debug: vi.fn(), error: vi.fn(), warn: vi.fn() } as never,
    );

    await runWithTenantContext({ organizationId: 'org-1' }, () =>
      service.patch('activity-1', { isRead: true }),
    );

    expect(activity.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'activity-1', isDeleted: false, organizationId: 'org-1' },
      }),
    );
    expectCloudGuardPasses('Activity', 'findFirst', activity.findFirst);
    expectCloudGuardPasses('Activity', 'findMany', activity.findMany);
  });
});

describe('ActivitiesService batched writes', () => {
  const logger = {
    debug: vi.fn(),
    error: vi.fn(),
    warn: vi.fn(),
  };

  function makeService() {
    const activity = {
      findMany: vi.fn().mockResolvedValue([]),
      update: vi.fn(({ where }: { where: { id: string } }) =>
        Promise.resolve({ id: where.id }),
      ),
      updateMany: vi.fn().mockResolvedValue({ count: 0 }),
    };
    const $transaction = vi.fn(async (work: (tx: unknown) => unknown) =>
      work({ activity }),
    );
    return {
      $transaction,
      activity,
      service: new ActivitiesService(
        { $transaction, activity } as never,
        logger as never,
      ),
    };
  }

  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('bulkUpdateScoped', () => {
    it('skips the database entirely for an empty id list', async () => {
      const { activity, service } = makeService();

      const result = await service.bulkUpdateScoped({
        ids: [],
        isRead: true,
        organizationId: 'org-1',
        userId: 'user-1',
      });

      expect(result).toEqual({ failed: [], updated: [] });
      expect(activity.findMany).not.toHaveBeenCalled();
    });

    it('partitions ids with a single owner-or-organization scoped read', async () => {
      const { activity, service } = makeService();
      activity.findMany.mockResolvedValue([
        { data: {}, id: 'activity-1' },
        { data: {}, id: 'activity-2' },
      ]);

      const result = await service.bulkUpdateScoped({
        ids: ['activity-1', 'activity-2', 'activity-foreign'],
        isDeleted: true,
        organizationId: 'org-1',
        userId: 'user-1',
      });

      expect(activity.findMany).toHaveBeenCalledTimes(1);
      expect(activity.findMany).toHaveBeenCalledWith({
        select: {
          action: true,
          data: true,
          entityId: true,
          entityModel: true,
          id: true,
          organizationId: true,
        },
        where: {
          id: { in: ['activity-1', 'activity-2', 'activity-foreign'] },
          isDeleted: false,
          OR: [{ userId: 'user-1' }, { organizationId: 'org-1' }],
        },
      });
      expect(result).toEqual({
        failed: ['activity-foreign'],
        updated: ['activity-1', 'activity-2'],
      });
    });

    it('collapses a flag-only change to one updateMany', async () => {
      const { activity, service } = makeService();
      activity.findMany.mockResolvedValue([
        { data: {}, id: 'activity-1' },
        { data: {}, id: 'activity-2' },
      ]);

      await service.bulkUpdateScoped({
        ids: ['activity-1', 'activity-2'],
        isDeleted: true,
        organizationId: 'org-1',
        userId: 'user-1',
      });

      expect(activity.updateMany).toHaveBeenCalledTimes(1);
      expect(activity.updateMany).toHaveBeenCalledWith({
        data: { isDeleted: true },
        where: {
          id: { in: ['activity-1', 'activity-2'] },
          isDeleted: false,
          OR: [{ userId: 'user-1' }, { organizationId: 'org-1' }],
        },
      });
      expect(activity.update).not.toHaveBeenCalled();
    });

    it('merges isRead into existing data inside a single transaction', async () => {
      const { $transaction, activity, service } = makeService();
      activity.findMany.mockResolvedValue([
        {
          data: { key: ActivityKey.POST_PUBLISHED, origin: ActionOrigin.MCP },
          id: 'activity-1',
        },
      ]);

      await service.bulkUpdateScoped({
        ids: ['activity-1'],
        isRead: true,
        organizationId: 'org-1',
        userId: 'user-1',
      });

      expect($transaction).toHaveBeenCalledTimes(1);
      expect(activity.update).toHaveBeenCalledTimes(1);
      expect(activity.update).toHaveBeenCalledWith({
        data: {
          data: expect.objectContaining({
            isRead: true,
            key: ActivityKey.POST_PUBLISHED,
            origin: ActionOrigin.MCP,
          }),
        },
        where: {
          id: 'activity-1',
          isDeleted: false,
          OR: [{ userId: 'user-1' }, { organizationId: 'org-1' }],
        },
      });
      expect(activity.updateMany).not.toHaveBeenCalled();
    });

    it('keeps the mark-read write inside the CLOUD tenant guard', async () => {
      const { activity, service } = makeService();
      activity.findMany.mockResolvedValue([{ data: {}, id: 'activity-1' }]);

      await runWithTenantContext({ organizationId: 'org-1' }, () =>
        service.bulkUpdateScoped({
          ids: ['activity-1'],
          isRead: true,
          organizationId: 'org-1',
          userId: 'user-1',
        }),
      );

      expectCloudGuardPasses('Activity', 'findMany', activity.findMany);
      expectCloudGuardPasses('Activity', 'update', activity.update);
    });

    it('deduplicates writes but still reports every requested id', async () => {
      const { activity, service } = makeService();
      activity.findMany.mockResolvedValue([{ data: {}, id: 'activity-1' }]);

      const result = await service.bulkUpdateScoped({
        ids: ['activity-1', 'activity-1'],
        isDeleted: true,
        organizationId: 'org-1',
        userId: 'user-1',
      });

      expect(activity.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ id: { in: ['activity-1'] } }),
        }),
      );
      expect(activity.updateMany).toHaveBeenCalledWith({
        data: { isDeleted: true },
        where: expect.objectContaining({ id: { in: ['activity-1'] } }),
      });
      expect(result.updated).toEqual(['activity-1', 'activity-1']);
    });

    it('never writes when no id passes the scope check', async () => {
      const { $transaction, activity, service } = makeService();
      activity.findMany.mockResolvedValue([]);

      const result = await service.bulkUpdateScoped({
        ids: ['activity-foreign'],
        isDeleted: true,
        organizationId: 'org-1',
        userId: 'user-1',
      });

      expect(activity.updateMany).not.toHaveBeenCalled();
      expect($transaction).not.toHaveBeenCalled();
      expect(result).toEqual({ failed: ['activity-foreign'], updated: [] });
    });
  });
});

describe('ActivitiesService generation hydration', () => {
  it.each([
    ['org-1', 'foreign-org'],
    [null, 'foreign-org'],
    ['org-1', null],
  ])(
    'refuses a mismatched ingredient for organization %s',
    async (organizationId, foreignOrganizationId) => {
      const findMany = vi
        .fn()
        .mockResolvedValue([
          { id: 'asset-1', organizationId: foreignOrganizationId },
        ]);
      const service = new ActivitiesService(
        { ingredient: { findMany } } as never,
        { debug: vi.fn(), error: vi.fn() } as never,
      );
      const row = {
        id: 'activity-1',
        entityId: 'asset-1',
        key: ActivityKey.IMAGE_PROCESSING,
        organizationId,
      } as Parameters<typeof service.hydrateGenerationActivities>[0][number];
      expect(await service.hydrateGenerationActivities([row])).toEqual([row]);
      expect(findMany).toHaveBeenCalledWith({
        select: GENERATION_INGREDIENT_SELECT,
        where: {
          isDeleted: false,
          organizationId,
          id: { in: ['asset-1'] },
        },
      });
    },
  );

  it('deduplicates assets in one batch per exact organization, including null scope', async () => {
    const findMany = vi.fn().mockResolvedValue([]);
    const service = new ActivitiesService(
      { ingredient: { findMany } } as never,
      { debug: vi.fn(), error: vi.fn() } as never,
    );
    const rows = [
      { entityId: 'asset-1', organizationId: 'org-1' },
      { entityId: 'asset-1', organizationId: 'org-1' },
      { entityId: 'asset-2', organizationId: 'org-1' },
      { entityId: 'asset-3', organizationId: 'org-2' },
      { entityId: 'asset-4', organizationId: null },
    ].map((scope, index) => ({
      ...scope,
      id: `activity-${index}`,
      key: ActivityKey.IMAGE_PROCESSING,
    })) as Parameters<typeof service.hydrateGenerationActivities>[0];

    expect(await service.hydrateGenerationActivities(rows)).toEqual(rows);
    expect(findMany).toHaveBeenCalledTimes(3);
    for (const [index, organizationId, ids] of [
      [1, 'org-1', ['asset-1', 'asset-2']],
      [2, 'org-2', ['asset-3']],
      [3, null, ['asset-4']],
    ] as const) {
      expect(findMany).toHaveBeenNthCalledWith(index, {
        select: GENERATION_INGREDIENT_SELECT,
        where: { organizationId, isDeleted: false, id: { in: ids } },
      });
    }
  });

  it('hydrates legacy self-hosted rows only from a null-organization ingredient', async () => {
    const ingredient = {
      id: 'asset-1',
      category: IngredientCategory.IMAGE,
      organizationId: null,
      status: IngredientStatus.GENERATED,
      metadata: null,
      updatedAt: new Date('2026-10-01T10:00:01Z'),
    };
    const findMany = vi.fn().mockResolvedValue([ingredient]);
    const service = new ActivitiesService(
      { ingredient: { findMany } } as never,
      { debug: vi.fn(), error: vi.fn() } as never,
    );
    const row = {
      id: 'activity-1',
      entityId: 'asset-1',
      key: ActivityKey.IMAGE_PROCESSING,
      createdAt: new Date('2026-10-01T10:00:00Z'),
      updatedAt: new Date('2026-10-01T10:00:00Z'),
    } as Parameters<typeof service.hydrateGenerationActivities>[0][number];

    const [result] = await service.hydrateGenerationActivities([row]);
    expect(result).toMatchObject({
      key: ActivityKey.IMAGE_GENERATED,
      ingredient,
    });
    expect(findMany).toHaveBeenCalledWith({
      select: GENERATION_INGREDIENT_SELECT,
      where: {
        organizationId: null,
        isDeleted: false,
        id: { in: ['asset-1'] },
      },
    });
  });
  it('matches processing and terminal callbacks by exact ingredient and tenant', async () => {
    const findFirst = vi.fn().mockResolvedValue(null);
    const service = new ActivitiesService(
      { activity: { findFirst } } as never,
      { debug: vi.fn(), error: vi.fn() } as never,
    );
    await service.findGenerationActivity(
      [ActivityKey.IMAGE_PROCESSING, ActivityKey.IMAGE_GENERATED],
      'asset-1',
      'user-1',
      'org-1',
    );
    expect(findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          organizationId: 'org-1',
          userId: 'user-1',
          isDeleted: false,
          action: {
            in: expect.arrayContaining([
              ActivityKey.IMAGE_PROCESSING,
              ActivityKey.IMAGE_GENERATED,
              ActivityKey.IMAGE_FAILED,
            ]),
          },
          OR: expect.arrayContaining([{ entityId: 'asset-1' }]),
        }),
      }),
    );
  });
});

describe('ActivitiesService charge outputs', () => {
  function serviceWith(assetOrganizationId: string) {
    const asset = {
      brandId: 'brand-1',
      id: 'video-1',
      organizationId: assetOrganizationId,
      sourceActionId: null,
    };
    const charge = {
      category: CreditTransactionCategory.DEDUCT,
      id: 'tx-1',
      metadata: { assetId: 'video-1' },
      organizationId: 'org-1',
      referenceId: null,
      referenceType: null,
      reservation: null,
      source: ActivitySource.VIDEO_GENERATION,
    };
    const empty = { findMany: async () => [] };
    return new ActivitiesService(
      {
        brand: empty,
        creditTransaction: { findMany: async () => [charge] },
        ingredient: {
          findMany: async ({ where }: { where: { isDeleted: boolean } }) =>
            where.isDeleted ? [] : [asset],
        },
        member: empty,
        organization: empty,
      } as never,
      { debug: vi.fn(), error: vi.fn() } as never,
    );
  }
  const row = {
    brandId: 'brand-1',
    entityId: 'tx-1',
    entityModel: 'CreditTransaction',
    id: 'activity-1',
    key: ActivityKey.CREDITS_REMOVE,
    organizationId: 'org-1',
    userId: null,
  } as unknown as Parameters<ActivitiesService['attachDisplayContext']>[0][0];

  it('attaches the video a charge paid for to its row', async () => {
    const [shown] = await serviceWith('org-1').attachDisplayContext([row]);
    expect(shown).toMatchObject({
      chargeOutputState: ChargeOutputState.AVAILABLE,
      ingredient: { id: 'video-1' },
    });
  });

  it("never attaches another organization's video", async () => {
    const [shown] = await serviceWith('org-2').attachDisplayContext([row]);
    expect(shown.chargeOutputState).toBe(ChargeOutputState.UNAVAILABLE);
    expect(shown).not.toHaveProperty('ingredient');
  });
});

describe('ActivitiesService unread count', () => {
  function makeService(rows: Row[]) {
    const stored = rows.map((row, index) => ({
      foldedIntoId: null,
      id: `row-${index}`,
      ...row,
    }));
    return new ActivitiesService(
      { activity: table(stored) } as never,
      { debug: vi.fn(), error: vi.fn() } as never,
    );
  }

  it('counts active rows whose read state is missing or false', async () => {
    const service = makeService([
      { data: { isRead: true }, isDeleted: false, organizationId: 'org-1' },
      { data: { isRead: false }, isDeleted: false, organizationId: 'org-1' },
      { data: {}, isDeleted: false, organizationId: 'org-1' },
      { data: null, isDeleted: false, organizationId: 'org-1' },
      { data: {}, isDeleted: true, organizationId: 'org-1' },
      { data: {}, isDeleted: false, organizationId: 'org-2' },
    ]);

    await expect(
      service.countUnread({ isDeleted: false, organizationId: 'org-1' }),
    ).resolves.toBe(3);
  });

  it('returns zero when nothing matches the scope', async () => {
    const service = makeService([
      { data: {}, isDeleted: false, organizationId: 'org-2' },
    ]);

    await expect(
      service.countUnread({ isDeleted: false, organizationId: 'org-1' }),
    ).resolves.toBe(0);
  });

  it('counts a read row once while a row it stands for is unread', async () => {
    const scope = { isDeleted: false, organizationId: 'org-1' };
    const service = makeService([
      { ...scope, data: { isRead: true }, id: 'generation' },
      ...['charge-1', 'charge-2'].map((id) => ({
        ...scope,
        data: {},
        foldedIntoId: 'generation',
        id,
      })),
    ]);

    await expect(
      service.countUnread({ ...scope, foldedIntoId: null }),
    ).resolves.toBe(1);
  });
});

describe('ActivitiesService writes to a row that stands for others', () => {
  const MEMBER = { organizationId: 'org-1', userId: 'user-1' };

  /** A video in `organizationId` generated twice; the newest row stands. */
  function makeFeed(organizationId = 'org-1', data: Row = {}) {
    const own = { organizationId };
    const asset = video('video-1', own);
    const owned = { ...own, data, userId: 'user-1' };
    const rows = [
      generationRow(asset, { ...owned, createdAt: at(1), id: 'older' }),
      generationRow(asset, { ...owned, createdAt: at(3), id: 'newer' }),
      chargeRow('tx', { ...owned, foldedIntoId: 'newer' }),
    ] as unknown as Row[];
    const activity = table(rows);
    const spied = {
      ...activity,
      findFirst: vi.fn(activity.findFirst),
      findMany: vi.fn(activity.findMany),
      update: vi.fn(activity.update),
      updateMany: vi.fn(activity.updateMany),
    };
    const prisma = withTransaction({
      activity: spied,
      creditTransaction: table([
        charge('tx', 78, { ...own, ...paidFor('video-1') }),
      ]),
      ingredient: table([asset]),
    });
    const service = new ActivitiesService(
      prisma as never,
      { debug: vi.fn(), error: vi.fn(), warn: vi.fn() } as never,
    );
    const stored = (id: string) => rows.find((row) => row.id === id);
    const asMember = <T>(work: () => Promise<T>) =>
      runWithTenantContext({ organizationId: 'org-1' }, work);
    return { activity: spied, asMember, service, stored };
  }

  it.each<[string, Row]>([
    ['is deleted', { isDeleted: true }],
    ['moves to another asset', { entityId: 'video-2' }],
    ['stops being a generation', { key: ActivityKey.POST_PUBLISHED }],
  ])('hands its charge to the next row when one %s', async (_name, change) => {
    const { asMember, service, stored } = makeFeed();

    await asMember(() => service.patch('newer', change));

    expect(stored('charge-tx')?.foldedIntoId).toBe('older');
  });

  it('marks its charge read and keeps what else the charge stored', async () => {
    const provenance = {
      generationEntry: 'agent',
      isConfirmedInConversation: true,
      origin: ActionOrigin.MCP,
      youtubeApprovalId: 'approval-1',
    };
    const { asMember, service, stored } = makeFeed('org-1', provenance);

    await asMember(() => service.patch('newer', { isRead: true }));

    expect(stored('charge-tx')?.data).toEqual({ ...provenance, isRead: true });
  });

  it('keeps every stored key when a list is marked read', async () => {
    const provenance = { generationEntry: 'agent', youtubeApprovalId: 'a-1' };
    const { asMember, service, stored } = makeFeed('org-1', provenance);

    await asMember(() =>
      service.bulkUpdateScoped({ ids: ['newer'], isRead: true, ...MEMBER }),
    );

    for (const id of ['newer', 'charge-tx'])
      expect(stored(id)?.data).toEqual({ ...provenance, isRead: true });
    expect(stored('older')?.data).toEqual(provenance);
  });

  it("marks the charge of the user's own row in another organization", async () => {
    const { activity, asMember, service, stored } = makeFeed('org-2');

    await asMember(() =>
      service.bulkUpdateScoped({ ids: ['newer'], isRead: true, ...MEMBER }),
    );

    expect(stored('charge-tx')?.data).toEqual({ isRead: true });
    await asMember(async () => {
      expectCloudGuardPasses('Activity', 'findMany', activity.findMany);
      expectCloudGuardPasses('Activity', 'update', activity.update);
    });
  });

  it("leaves a colleague's charge in another organization unread", async () => {
    const { asMember, service, stored } = makeFeed('org-2');
    Object.assign(stored('charge-tx') ?? {}, { userId: 'user-2' });

    await asMember(() =>
      service.bulkUpdateScoped({ ids: ['newer'], isRead: true, ...MEMBER }),
    );

    expect(stored('newer')?.data).toEqual({ isRead: true });
    expect(stored('charge-tx')?.data).toEqual({});
  });

  it('refolds a deleted row under its own organization', async () => {
    const { activity, asMember, service, stored } = makeFeed('org-2');
    const scopes: unknown[] = [];
    const findFirst = activity.findFirst.getMockImplementation();
    activity.findFirst.mockImplementation(async (args) => {
      scopes.push([
        getTenantContext()?.organizationId,
        args.where?.organizationId,
      ]);
      return (await findFirst?.(args)) ?? null;
    });

    await asMember(() =>
      service.bulkUpdateScoped({ ids: ['newer'], isDeleted: true, ...MEMBER }),
    );

    expect(stored('charge-tx')?.foldedIntoId).toBe('older');
    expect(scopes).toEqual([['org-2', 'org-2']]);
  });
});

describe('ActivitiesService failed upscales and reframes', () => {
  const upscale = video('upscale', { category: 'IMAGE', status: 'FAILED' });
  const image = video('image', { category: 'IMAGE', status: 'FAILED' });
  /** The upscale's own row, the second one it used to get, and a plain image. */
  const rows = () =>
    [
      generationRow(
        upscale,
        { id: 'own' },
        ActivityKey.IMAGE_UPSCALE_PROCESSING,
      ),
      generationRow(
        upscale,
        { createdAt: at(3), id: 'second' },
        ActivityKey.IMAGE_FAILED,
      ),
      generationRow(image, { id: 'image' }, ActivityKey.IMAGE_FAILED),
    ] as unknown as Row[];
  const makeService = (stored: Row[]) =>
    new ActivitiesService(
      {
        activity: table(stored),
        ingredient: table([upscale, image]),
      } as never,
      { debug: vi.fn(), error: vi.fn(), warn: vi.fn() } as never,
    );
  const asMember = <T>(work: () => Promise<T>) =>
    runWithTenantContext({ organizationId: 'org-1' }, work);
  const where = { isDeleted: false, organizationId: 'org-1' };

  it('lists and counts one failure once', async () => {
    const service = makeService(rows());

    const { docs, totalDocs } = await asMember(() =>
      service.findAll({ where }, { limit: 10, page: 1 }),
    );

    expect(docs.map(({ id, key }) => [id, key])).toEqual([
      ['own', ActivityKey.IMAGE_UPSCALE_FAILED],
      ['image', ActivityKey.IMAGE_FAILED],
    ]);
    expect(totalDocs).toBe(2);
    expect(await asMember(() => service.countUnread(where))).toBe(2);
  });

  it('finds the row a failure settles on, inside its organization', async () => {
    const [own] = rows();
    const service = makeService([own as Row]);

    expect(await service.findFailableGeneration('upscale', 'org-1')).toEqual(
      expect.objectContaining({ id: 'own' }),
    );
    expect(await service.findFailableGeneration('upscale', 'org-2')).toBeNull();
    expect(await service.findFailableGeneration('image', 'org-1')).toBeNull();
  });
});
