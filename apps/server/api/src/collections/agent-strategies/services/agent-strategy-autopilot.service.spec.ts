import {
  BRAND,
  createAutopilotWorld,
  ORG,
  STRATEGY,
  USER,
} from '@api/collections/agent-strategies/services/agent-strategy-autopilot.world.testing';
import { runWithBrandLimit } from '@libs/prisma/brand-limit.context';

vi.unmock('@genfeedai/prisma');

type World = ReturnType<typeof createAutopilotWorld>;

const statuses = (world: World) =>
  world.opportunities().map((row) => row.status);

const video = {
  estimatedCreditCost: 40,
  formatCandidates: ['video'],
  topic: 'Launch teaser',
};

const media = ['https://cdn.example/video.mp4'];

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-09-09T12:00:00Z'));
});

afterEach(() => {
  vi.useRealTimers();
});

describe('report now', () => {
  // A brand-limited request would store a partial total.
  it('refuses a brand-limited request on a strategy that covers every brand', async () => {
    const world = createAutopilotWorld({ brandId: null });

    await expect(
      runWithBrandLimit([BRAND], () =>
        world.service.generateStrategyReport(STRATEGY, ORG),
      ),
    ).rejects.toThrow('This report covers the whole organization');
    expect(world.reports()).toEqual([]);
  });

  it('stores the report for a caller who sees every brand', async () => {
    const world = createAutopilotWorld({ brandId: null });

    await world.service.generateStrategyReport(STRATEGY, ORG);

    expect(world.reports()).toMatchObject([{ reportType: 'daily' }]);
  });
});

describe('listing opportunities', () => {
  function withEleven() {
    const world = createAutopilotWorld();
    for (let priority = 1; priority <= 11; priority++)
      world.queue({ priorityScore: priority, topic: `Topic ${priority}` });
    return world;
  }

  it('returns one page of the open rows, highest priority first', async () => {
    const world = withEleven();

    const result = await world.service.listStrategyOpportunities(
      STRATEGY,
      ORG,
      { limit: 10, page: 2 },
    );

    expect(result.docs.map((doc) => doc.topic)).toEqual(['Topic 1']);
    expect(result.totalDocs).toBe(11);
  });

  it('defaults to a bounded first page and caps an oversized limit', async () => {
    const world = withEleven();
    const list = (query?: { limit: number; page: number }) =>
      world.service.listStrategyOpportunities(STRATEGY, ORG, query);

    await expect(list()).resolves.toMatchObject({ limit: 20, page: 1 });
    await expect(list({ limit: 5_000, page: 3 })).resolves.toMatchObject({
      limit: 100,
      page: 3,
    });
  });

  it('plans before it reads, so a new gap is already listed', async () => {
    const world = createAutopilotWorld({
      config: {
        opportunitySources: { evergreenCadenceEnabled: true },
      },
    });

    const result = await world.service.listStrategyOpportunities(STRATEGY, ORG);

    expect(result.docs).toMatchObject([{ sourceType: 'evergreen' }]);
  });

  it('shows nothing of the strategy to another organization', async () => {
    const world = withEleven();

    await expect(
      world.service.listStrategyOpportunities(STRATEGY, 'org-2'),
    ).rejects.toThrow();
  });
});

describe('a queued run', () => {
  it('records what it spent and reports on the run', async () => {
    const world = createAutopilotWorld({
      config: {
        budgetPolicy: { monthlyCreditBudget: 3000, reserveTrendBudget: 125 },
        reportingPolicy: { dailyDigestEnabled: true },
      },
    });
    world.queue({ sourceType: 'trend' });

    await expect(world.run()).resolves.toMatchObject({
      contentGenerated: 1,
      summary: expect.stringContaining('processed 1 opportunities'),
    });

    expect(world.strategyRow.config).toMatchObject({
      expectedSpendToDate: 900,
      reserveTrendBudgetRemaining: 115,
    });
    expect(world.reports()).toMatchObject([{ reportType: 'daily' }]);
  });

  it('cannot be started for another organization', async () => {
    const world = createAutopilotWorld();
    world.queue();

    await expect(
      world.service.executeQueuedRun({
        organizationId: 'org-2',
        runId: 'run-1',
        strategyId: STRATEGY,
        userId: USER,
      }),
    ).rejects.toThrow();
    expect(world.writer.requests).toEqual([]);
  });

  // The stored totals can be stale; the ledger decides.
  it('writes nothing once the month is spent', async () => {
    const world = createAutopilotWorld({
      config: { monthToDateCreditsUsed: 0 },
    });
    world.queue();
    world.ledger.month = 500;

    await expect(world.run()).resolves.toMatchObject({ creditsUsed: 0 });

    expect(world.writer.requests).toEqual([]);
    expect(statuses(world)).toEqual(['queued']);
  });

  it('expires what is past its day instead of writing it', async () => {
    const world = createAutopilotWorld();
    world.queue({ expiresAt: new Date(Date.now() - 1).toISOString() });

    await world.run();

    expect(statuses(world)).toEqual(['expired']);
    expect(world.writer.requests).toEqual([]);
  });

  // Today's one slot must go to work that can still be written.
  it('spends no slot on an opportunity already dealt with', async () => {
    const world = createAutopilotWorld();
    world.queue({ priorityScore: 99, status: 'approved' });
    world.queue({ priorityScore: 50 });

    await expect(world.run()).resolves.toMatchObject({ contentGenerated: 1 });
  });

  it('takes two a day at the default X cadence', async () => {
    const world = createAutopilotWorld({
      config: { postsPerWeek: undefined },
    });
    for (const topic of ['one', 'two', 'three']) world.queue({ topic });

    await expect(world.run()).resolves.toMatchObject({ contentGenerated: 2 });
  });

  it.each([
    ['no weekly target', { platforms: ['instagram'], postsPerWeek: undefined }],
    ['a weekly target of zero', { postsPerWeek: 0 }],
  ])('takes every queued opportunity with %s', async (_label, config) => {
    const world = createAutopilotWorld({ config });
    for (const topic of ['one', 'two', 'three']) world.queue({ topic });

    await expect(world.run()).resolves.toMatchObject({ contentGenerated: 3 });
  });

  it('leaves video queued when it has no priced generator', async () => {
    const world = createAutopilotWorld();
    world.queue(video);

    await expect(world.run()).resolves.toMatchObject({ contentGenerated: 0 });

    expect(statuses(world)).toEqual(['queued']);
  });
});

describe('a cadence run', () => {
  const cadence = (extra: Record<string, unknown> = {}) =>
    createAutopilotWorld({
      config: {
        postsPerWeek: 1,
        publishingCeilingPerWeek: 7,
        readyDraftReserve: 0,
        ...extra,
      },
    });
  const scheduledPost = (world: World) =>
    world.insertPost({
      id: 'already-scheduled',
      scheduledDate: new Date(),
      targetExecutionState: 'scheduled',
    });

  it('refuses to run without the billable generator', async () => {
    const world = cadence();

    await expect(world.run()).rejects.toThrow('billable workflow draft');
    expect(world.writer.requests).toEqual([]);
  });

  it('keeps a reserve draft in review even when publishing is allowed', async () => {
    const world = cadence({ readyDraftReserve: 2 });
    scheduledPost(world);
    const generator = world.createGenerator();

    await expect(
      world.run({ ...generator, creditBudget: 10 }),
    ).resolves.toMatchObject({ contentGenerated: 2, creditsUsed: 4 });

    expect(world.scheduled().map((post) => post.id)).toEqual([
      'already-scheduled',
    ]);
    expect(world.reviews).toHaveLength(2);
    expect(world.writer.requests).toEqual([]);
  });

  it('writes nothing while scheduled and pending content cover both minimums', async () => {
    const world = cadence({ readyDraftReserve: 1 });
    scheduledPost(world);
    world.queue({ status: 'generating' });
    const generator = world.createGenerator();

    await world.run({ ...generator, creditBudget: 10 });

    expect(generator.calls).toEqual([]);
    expect(world.opportunities()).toHaveLength(1);
  });

  it('always hands a video to review', async () => {
    const world = cadence();
    world.queue(video);
    const generator = world.createGenerator({ creditsUsed: 32, media });

    await expect(
      world.run({ ...generator, creditBudget: 100 }),
    ).resolves.toMatchObject({ contentGenerated: 1, creditsUsed: 32 });

    expect(generator.calls).toMatchObject([{ format: 'video' }]);
    expect(world.scorer.scored).toEqual([]);
    expect(world.scheduled()).toEqual([]);
    expect(world.reviews[0].input.items).toMatchObject([
      { format: 'video', mediaUrl: media[0], postId: 'generated-1' },
    ]);
    expect(world.opportunities()[0]).toMatchObject({
      decisionReason: expect.stringContaining('requires human review'),
      status: 'approved',
    });
  });

  it('leaves the second video as much of the budget as the first', async () => {
    const world = cadence({ postsPerWeek: 2 });
    world.queue({ ...video, topic: 'First' });
    world.queue({ ...video, topic: 'Second' });
    // A model is chosen up to the share, so each draft spends all of it.
    const generator = world.createGenerator({ media, spendShare: true });

    await expect(
      world.run({ ...generator, creditBudget: 90 }),
    ).resolves.toMatchObject({ contentGenerated: 2, creditsUsed: 90 });

    expect(generator.calls.map((call) => call.creditShare)).toEqual([45, 45]);
  });

  it('records why the generator held a draft', async () => {
    const world = cadence();
    world.queue({ formatCandidates: ['image'] });
    const heldReason = 'The image quote exceeds the remaining run budget.';

    await world.run({
      ...world.createGenerator({ heldReason }),
      creditBudget: 100,
    });

    expect(world.opportunities()[0]).toMatchObject({
      decisionReason: heldReason,
      status: 'held',
    });
  });
});

describe('a daily video plan', () => {
  async function runPlan(prepare: (world: World) => void = () => {}) {
    const world = createAutopilotWorld({
      config: {
        dailyCreditBudget: 300,
        opportunitySources: { evergreenCadenceEnabled: true },
        topics: ['First', 'Second'],
        videosPerDay: 3,
        weeklyCreditBudget: 2000,
      },
    });
    prepare(world);
    const generator = world.createGenerator({ creditsUsed: 10, media });
    await world.run({ ...generator, creditBudget: 300 });
    return { formats: generator.calls.map((call) => call.format), world };
  }

  const waiting = (world: World, columns: Record<string, unknown> = {}) => {
    for (let index = 0; index < 21; index++)
      world.insertPost({
        category: 'VIDEO',
        createdAt: new Date('2026-09-01T12:00:00Z'),
        id: `waiting-${index}`,
        ...columns,
      });
  };

  it('creates the whole count from rotating topics on a fresh day', async () => {
    const { formats, world } = await runPlan();

    expect(formats).toEqual(['video', 'video', 'video']);
    expect(new Set(world.opportunities().map((row) => row.topic))).toEqual(
      new Set(['First', 'Second']),
    );
  });

  it('counts earlier runs, and a video for several channels only once', async () => {
    const { formats } = await runPlan((world) => {
      world.insertPost({ category: 'VIDEO', groupId: 'one' });
      world.insertPost({ category: 'VIDEO', groupId: 'one' });
      world.insertPost({ category: 'VIDEO' });
    });

    expect(formats).toEqual(['video']);
  });

  it('stops while a week of videos waits for review', async () => {
    const { formats, world } = await runPlan((prepared) => waiting(prepared));

    expect(formats).toEqual([]);
    expect(world.opportunities()).toEqual([]);
  });

  it('does not count rejected videos as waiting', async () => {
    const { formats } = await runPlan((world) =>
      waiting(world, { reviewDecision: 'REJECTED' }),
    );

    expect(formats).toHaveLength(3);
  });
});
