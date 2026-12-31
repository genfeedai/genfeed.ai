import {
  BRAND,
  createAutopilotWorld,
  ORG,
  STRATEGY,
} from '@api/collections/agent-strategies/services/agent-strategy-autopilot.world.testing';
import type { Row } from '@api/shared/testing/in-memory-tables';
import { TargetExecutionState } from '@genfeedai/contracts';

vi.unmock('@genfeedai/prisma');

type World = ReturnType<typeof createAutopilotWorld>;

/** One reading of a published post. */
const measure = (world: World, id: string, result: Row = {}, post: Row = {}) =>
  world.measure(id, result, {
    targetExecutionState: TargetExecutionState.PUBLISHED,
    ...post,
  });

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

const scheduled = (at: Date) => ({
  scheduledDate: at,
  targetExecutionState: 'scheduled',
});

afterEach(() => {
  vi.useRealTimers();
});

describe('what went out this week', () => {
  const cadenceOf = async (world: World) =>
    world.performance.getPublishingCadence(await world.strategy());

  it('counts one piece of content once across its accounts', async () => {
    const world = createAutopilotWorld();
    world.insertPost({ groupId: 'group', ...scheduled(new Date()) });
    world.insertPost({ groupId: 'group', ...scheduled(new Date()) });

    await expect(cadenceOf(world)).resolves.toEqual({ today: 1, week: 1 });
  });

  it("counts neither drafts, completed runs nor another organization's posts", async () => {
    const world = createAutopilotWorld({
      config: { runHistory: [{ completedAt: new Date().toISOString() }] },
    });
    world.insertPost({ scheduledDate: new Date() });
    world.insertPost({ organizationId: 'org-2', ...scheduled(new Date()) });

    await expect(cadenceOf(world)).resolves.toEqual({ today: 0, week: 0 });
  });
});

describe('the cadence status', () => {
  const config = {
    publishingCeilingPerWeek: 14,
    readyDraftReserve: 3,
    timezone: 'Europe/Malta',
  };
  const statusOf = async (world: World) =>
    world.performance.getCadenceStatus(await world.strategy());

  it('counts later schedules in the local week, once per fan-out', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-10-08T12:00:00Z'));
    const world = createAutopilotWorld({ config });
    const saturday = new Date('2026-10-10T12:00:00Z');
    world.insertPost({ groupId: 'group', ...scheduled(saturday) });
    world.insertPost({ groupId: 'group', ...scheduled(saturday) });
    world.insertPost({ brandId: 'brand-2', ...scheduled(saturday) });

    await expect(statusOf(world)).resolves.toMatchObject({
      postingShortfall: 2,
      publicationSlots: 13,
      readyDrafts: 0,
      reserveShortfall: 3,
      week: 1,
    });
  });

  it('reports an exhausted budget only when a limit the owner set is spent', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-02T08:00:00.000Z'));
    const reasons = async (monthlyCreditBudget?: number) => {
      const world = createAutopilotWorld({
        config: {
          ...config,
          budgetPolicy: { monthlyCreditBudget },
          dailyCreditBudget: 500,
          weeklyCreditBudget: undefined,
        },
      });
      world.ledger.month = 500;
      world.ledger.week = 500;
      return (await statusOf(world)).reasons.join(' ');
    };

    expect(await reasons()).not.toContain('credit budget is exhausted');
    expect(await reasons(500)).toContain('credit budget is exhausted');
  });
});

describe('the strategy report', () => {
  const report = (world: World) =>
    world.performance.generateStrategyReport(STRATEGY, ORG, 'daily');

  it('covers its period and takes the latest reading of each post', async () => {
    const world = createAutopilotWorld();
    measure(world, 'p1', {
      clicks: 10,
      hookUsed: 'Winner',
      performanceScore: 80,
      views: 100,
    });
    measure(world, 'p1', {
      clicks: 5,
      measuredAt: new Date(Date.now() - 1000),
      performanceScore: 70,
      views: 50,
    });
    measure(world, 'old', {
      measuredAt: new Date(Date.now() - 3 * DAY),
      views: 999,
    });
    measure(world, 'foreign', { organizationId: 'org-2', views: 999 });

    await report(world);

    expect(world.reports()).toMatchObject([
      {
        clicks: 10,
        impressions: 100,
        publishedCount: 3,
        reportType: 'daily',
        topHooks: ['Winner'],
        visits: null,
      },
    ]);
  });

  it('scores platform and format pairs without YouTube', async () => {
    const world = createAutopilotWorld();
    measure(world, 'video', {
      contentType: 'video',
      performanceScore: 90,
      platform: 'youtube',
    });
    measure(world, 'text', { performanceScore: 40 });

    const snapshot = await world.performance.getPerformanceSnapshot(
      STRATEGY,
      ORG,
    );

    expect(snapshot.bestPlatformFormatPairs).toEqual([
      { format: 'text', platform: 'twitter', score: 40 },
    ]);
  });

  it('marks totals as sampled when there is more than it reads', async () => {
    const world = createAutopilotWorld();
    for (let index = 0; index < 251; index++)
      measure(world, `p${index}`, { views: 1 });

    await report(world);

    expect(world.reports()).toMatchObject([
      {
        allocationChanges: expect.arrayContaining([
          expect.stringContaining('not complete strategy totals'),
        ]),
        impressions: 250,
        metadata: {
          sampling: {
            limit: 250,
            matchedMeasurements: 251,
            matchedPosts: 251,
            truncated: true,
          },
        },
      },
    ]);
  });

  it('refuses a strategy of another organization and stores nothing', async () => {
    const world = createAutopilotWorld();

    await expect(
      world.performance.generateStrategyReport(STRATEGY, 'org-2'),
    ).rejects.toThrow();
    expect(world.reports()).toEqual([]);
  });
});

describe('confirming publication', () => {
  function approved(states: Record<string, unknown>[]) {
    const world = createAutopilotWorld();
    world.queue({
      metadata: { postIds: ['a', 'b'] },
      status: 'approved',
    });
    states.forEach((columns, index) => {
      world.insertPost({ id: ['a', 'b'][index], ...columns });
    });
    return world;
  }
  const reconcile = async (world: World) => {
    await world.performance.reconcilePublications(await world.strategy());
    return world.opportunities()[0];
  };
  const published = {
    publishedAt: new Date(),
    targetExecutionState: 'published',
  };

  it('marks the opportunity published once every account confirms', async () => {
    const world = approved([published, published]);

    await expect(reconcile(world)).resolves.toMatchObject({
      status: 'published',
    });
  });

  it.each([
    ['one is still scheduled', { targetExecutionState: 'scheduled' }],
    // It only left a draft on its provider.
    [
      'one is only a provider draft',
      { externalId: '4821', targetExecutionState: 'published' },
    ],
  ])('waits while %s', async (_label, second) => {
    const world = approved([published, second]);

    await expect(reconcile(world)).resolves.toMatchObject({
      status: 'approved',
    });
  });

  it.each([
    ['is missing', [published], 'missing or deleted'],
    [
      'was deleted',
      [published, { ...published, isDeleted: true }],
      'missing or deleted',
    ],
    [
      'failed',
      [published, { targetExecutionState: 'failed' }],
      'publication failed',
    ],
  ])(
    'holds the opportunity when a linked post %s',
    async (_label, states, reason) => {
      const world = approved(states);

      await expect(reconcile(world)).resolves.toMatchObject({
        decisionReason: expect.stringContaining(reason),
        status: 'held',
      });
    },
  );
});

describe('best posting windows', () => {
  const NOW = Date.parse('2026-10-20T00:00:00Z');
  const THURSDAY = Date.parse('2026-07-30T18:00:00Z');
  const MONDAY = Date.parse('2026-08-03T13:30:00Z');

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
  });

  /** One post a week, each measured 36 hours after it went out. */
  function weekly(
    world: World,
    prefix: string,
    platform: string,
    firstMs: number,
    weeks: number,
    engagementRate: number,
  ) {
    for (let week = 0; week < weeks; week++) {
      const publishedAt = new Date(firstMs + week * 7 * DAY);
      measure(
        world,
        `${prefix}-${week}`,
        {
          engagementRate,
          measuredAt: new Date(publishedAt.getTime() + 36 * HOUR),
        },
        { platform, publishedAt },
      );
    }
  }

  const windows = async (world: World) =>
    (await world.performance.getPerformanceSnapshot(STRATEGY, ORG))
      .bestPostingWindows;

  it('ranks the slots of a platform by median engagement', async () => {
    const world = createAutopilotWorld();
    weekly(world, 'thu', 'TWITTER', THURSDAY, 11, 0.05);
    weekly(world, 'mon', 'TWITTER', MONDAY, 11, 0.01);

    await expect(windows(world)).resolves.toEqual([
      'Thu 18:00-21:00',
      'Mon 12:00-15:00',
    ]);
  });

  it('names the platform when several platforms learned something', async () => {
    const world = createAutopilotWorld();
    weekly(world, 'tw-a', 'TWITTER', THURSDAY, 11, 0.03);
    weekly(world, 'tw-b', 'TWITTER', THURSDAY + HOUR, 11, 0.03);
    weekly(world, 'ig-a', 'INSTAGRAM', MONDAY, 11, 0.03);
    weekly(world, 'ig-b', 'INSTAGRAM', MONDAY + HOUR / 2, 11, 0.03);

    await expect(windows(world)).resolves.toEqual([
      expect.stringMatching(/^instagram Mon 12:00-15:00$/i),
      expect.stringMatching(/^twitter Thu 18:00-21:00$/i),
    ]);
  });

  it('reports nothing instead of a guess from too few measured posts', async () => {
    const world = createAutopilotWorld();
    weekly(world, 'thu', 'TWITTER', THURSDAY, 6, 0.05);

    await expect(windows(world)).resolves.toEqual([]);
  });

  it('learns only from the posts of the strategy and its brand', async () => {
    const world = createAutopilotWorld();
    weekly(world, 'thu', 'TWITTER', THURSDAY, 11, 0.05);
    for (const post of world.posts())
      post.brandId = post.brandId === BRAND ? 'brand-2' : post.brandId;

    await expect(windows(world)).resolves.toEqual([]);
  });
});
