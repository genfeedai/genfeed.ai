import { runWithActionOrigin } from '@api/action-origin/action-origin.context';
import {
  IN_APP_CALLERS,
  OUTSIDE_CALLERS,
} from '@api/action-origin/youtube-app-only.testing';
import {
  type AutopilotWorldOptions,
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

const evergreen = {
  evergreenCadenceEnabled: true,
  trendWatchersEnabled: false,
};
const watching = {
  evergreenCadenceEnabled: false,
  trendWatchersEnabled: true,
};

async function plan(world: World, isRefresh = false) {
  await world.planning.refreshOpportunities(await world.strategy(), isRefresh);
  return world.opportunities();
}

const refs = (rows: { sourceRef?: unknown }[]) =>
  rows.map((row) => row.sourceRef);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-09-06T12:00:00Z'));
});

afterEach(() => {
  vi.useRealTimers();
});

describe('planning evergreen opportunities', () => {
  it('queues nothing twice on one day and renews with the next topic', async () => {
    const world = createAutopilotWorld({
      config: {
        opportunitySources: evergreen,
        topics: ['First', 'Second'],
      },
    });

    const [first] = await plan(world);
    await plan(world);
    expect(world.opportunities()).toHaveLength(1);

    vi.setSystemTime(new Date('2026-09-07T12:00:00Z'));
    const [, next] = await plan(world);

    expect(next.sourceRef).not.toBe(first.sourceRef);
    expect(next.topic).not.toBe(first.topic);
  });

  it.each([
    ['2026-03-08T05:00:00Z', '2026-03-09T04:00:00.000Z'],
    ['2026-11-01T04:00:00Z', '2026-11-02T05:00:00.000Z'],
    ['2026-09-07T02:00:00Z', '2026-09-07T04:00:00.000Z'],
  ])(
    'expires the day at the next local midnight across clock changes (%s)',
    async (now, midnight) => {
      vi.setSystemTime(new Date(now));
      const world = createAutopilotWorld({
        config: {
          opportunitySources: evergreen,
          timezone: 'America/New_York',
        },
      });

      const [queued] = await plan(world);

      expect(new Date(String(queued.expiresAt))).toEqual(new Date(midnight));
    },
  );

  describe('at the default X cadence of two a day', () => {
    const config = {
      opportunitySources: evergreen,
      postsPerWeek: undefined,
    };

    it('queues two distinct items, rotating the topics', async () => {
      const world = createAutopilotWorld({
        config: { ...config, topics: ['First', 'Second'] },
      });

      await plan(world);
      const queued = await plan(world);

      expect(new Set(refs(queued)).size).toBe(2);
      expect(queued.map((row) => row.topic).sort()).toEqual([
        'First',
        'Second',
      ]);
    });

    it('queues nothing once two posts went out today', async () => {
      const world = createAutopilotWorld({ config });
      for (const id of ['a', 'b'])
        world.insertPost({
          id,
          publishedAt: new Date(),
          targetExecutionState: 'published',
        });

      expect(await plan(world)).toEqual([]);
    });

    it('respects an explicit cadence of zero', async () => {
      const world = createAutopilotWorld({
        config: { ...config, postsPerWeek: 0 },
      });

      expect(await plan(world)).toEqual([]);
    });
  });
});

describe('planning from trends', () => {
  const trendRows = [
    { id: 't1', topic: 'Spanish election results', viralityScore: 99 },
    { id: 't2', topic: 'NFL playoff picture', viralityScore: 97 },
    { id: 't3', topic: 'AI video tools are changing ads', viralityScore: 40 },
    {
      id: 't4',
      metadata: { hashtags: ['contentmarketing'] },
      topic: 'Weekend roundup',
      viralityScore: 30,
    },
  ];

  function watcher(terms: string[], config: Record<string, unknown> = {}) {
    const world = createAutopilotWorld({
      config: {
        opportunitySources: watching,
        postsPerWeek: 0,
        topics: [],
        ...config,
      },
    });
    world.niche.terms = terms;
    world.trends.chart = trendRows;
    return world;
  }

  it('queues only the trends that match the brand niche', async () => {
    const world = watcher(['ai video', 'content marketing']);

    expect(refs(await plan(world))).toEqual(['t3', 't4']);
  });

  it("queues a trend that matches the agent's topic when the brand has no niche", async () => {
    const world = watcher([], { topics: ['NFL'] });

    expect(refs(await plan(world))).toEqual(['t2']);
  });

  it('reads no chart when neither the brand nor the agent has a niche', async () => {
    const world = watcher([]);

    expect(await plan(world)).toEqual([]);
    expect(world.trends.asked).toEqual([]);
  });

  it('keeps off-topic trends out after a refresh too', async () => {
    const world = watcher(['ai video']);
    world.trends.chart = trendRows.slice(0, 2);

    expect(await plan(world, true)).toEqual([]);
  });

  it('stores the posts behind a trend on the opportunity', async () => {
    const world = watcher(['ai video']);
    world.trends.sources = [
      {
        authorHandle: 'maker',
        contentType: 'tweet',
        id: 'source-1',
        platform: 'twitter',
        sourceUrl: 'https://x.com/maker/status/1',
        text: 'One prompt,\nten ad variants.',
      },
      {
        contentType: 'tweet',
        id: 'source-2',
        platform: 'twitter',
        sourceUrl: 'https://x.com/other/status/2',
      },
    ];

    const [queued] = await plan(world);

    expect(queued.metadata).toMatchObject({
      sourcePosts: [
        {
          authorHandle: 'maker',
          sourceUrl: 'https://x.com/maker/status/1',
          text: 'One prompt, ten ad variants.',
        },
      ],
    });
  });

  it('still queues the trend, and says why, when its posts cannot be read', async () => {
    const world = watcher(['ai video']);
    world.trends.isSourceReadDown = true;

    expect(refs(await plan(world))).toEqual(['t3']);
    expect(world.warnings).toMatchObject([{ details: { trendId: 't3' } }]);
  });

  it('logs a failed refresh and still queues the evergreen item', async () => {
    const world = watcher(['ai video'], {
      opportunitySources: {
        evergreenCadenceEnabled: true,
        trendWatchersEnabled: true,
      },
      postsPerWeek: 3,
    });
    world.trends.isDown = true;

    expect(await plan(world, true)).toMatchObject([
      { sourceType: 'evergreen' },
    ]);
    expect(world.warnings).toMatchObject([
      {
        details: {
          organizationId: ORG,
          platform: 'twitter',
          strategyId: STRATEGY,
        },
        message: expect.stringContaining('trend refresh failed'),
      },
    ]);
  });

  describe('YouTube trends stay in the Genfeed app', () => {
    const asked = async () => {
      const world = watcher(['ai video'], {
        platforms: ['youtube', 'tiktok'],
      });
      await plan(world);
      return world.trends.asked;
    };

    it.each(OUTSIDE_CALLERS)(
      'plans from the other platforms for %s',
      async (_name, caller) => {
        expect(await runWithActionOrigin(caller, asked)).toEqual(['tiktok']);
      },
    );

    it.each(IN_APP_CALLERS)(
      'plans from YouTube too for %s',
      async (_name, caller) => {
        expect(await runWithActionOrigin(caller, asked)).toEqual([
          'youtube',
          'tiktok',
        ]);
      },
    );
  });
});

describe('planning from the news', () => {
  const story = (id: string, matchedTerms: string[]) => ({
    id,
    matchedTerms,
    sourceName: 'Daily Bean',
    summary: `Summary\nof ${id}`,
    title: `Story ${id}`,
    url: `https://n.example/${id}`,
  });

  function reader(options: Record<string, unknown> = watching) {
    const world = createAutopilotWorld({
      config: {
        opportunitySources: options,
        postsPerWeek: 0,
        topics: ['espresso'],
      },
    });
    world.news.items = [story('n1', ['coffee'])];
    return world;
  }

  it('queues the first three stories that match, with the story to write from', async () => {
    const world = reader();
    world.news.items = [
      story('n1', ['espresso']),
      story('n2', []),
      story('n3', ['coffee']),
      story('n4', ['coffee']),
      story('n5', ['coffee']),
    ];

    const queued = await plan(world);

    expect(refs(queued)).toEqual([
      'event:news:n1',
      'event:news:n3',
      'event:news:n4',
    ]);
    expect(queued[0]).toMatchObject({
      metadata: {
        story: {
          sourceName: 'Daily Bean',
          summary: 'Summary of n1',
          title: 'Story n1',
          url: 'https://n.example/n1',
        },
        trigger: 'news',
      },
      sourceType: 'event',
      topic: 'Story n1',
    });
  });

  it('queues none when the agent does not watch trends', async () => {
    const world = reader({
      evergreenCadenceEnabled: false,
      trendWatchersEnabled: false,
    });

    expect(await plan(world)).toEqual([]);
  });

  // News searches are paid.
  it('queues none for an organization without Discovery', async () => {
    const world = reader();
    world.news.isDiscoveryOn = false;

    expect(await plan(world)).toEqual([]);
  });

  it('still queues trends when the news cannot be read', async () => {
    const world = reader();
    world.news.isDown = true;
    world.trends.chart = [
      { id: 't1', topic: 'Espresso at home', viralityScore: 60 },
    ];

    expect(refs(await plan(world))).toEqual(['t1']);
  });
});

describe('planning from winning hooks', () => {
  function hooked(
    hooks: [string, number][],
    options: AutopilotWorldOptions['config'] = {},
  ) {
    const world = createAutopilotWorld({
      config: {
        opportunitySources: evergreen,
        postsPerWeek: 0,
        ...options,
      },
    });
    hooks.forEach(([hookUsed, performanceScore], index) => {
      measure(world, `p${index}`, { hookUsed, performanceScore });
    });
    return world;
  }

  it('queues the best three and ignores posts nobody saw', async () => {
    const world = hooked([
      ['Third', 20],
      ['First', 90],
      ['Nobody saw this', 0],
      ['Second', 50],
      ['Fourth', 10],
    ]);

    expect((await plan(world)).map((row) => row.topic)).toEqual([
      'First',
      'Second',
      'Third',
    ]);
  });

  it('queues nothing when no post has results', async () => {
    expect(await plan(hooked([['Unseen', 0]]))).toEqual([]);
  });

  it("uses the agent's own format and its cost", async () => {
    const world = hooked([['First', 90]], { agentType: 'video_creator' });

    expect(await plan(world)).toMatchObject([
      { estimatedCreditCost: 40, formatCandidates: ['video'] },
    ]);
  });

  it('lets a hook return in a later month', async () => {
    vi.setSystemTime(new Date('2026-11-20T12:00:00Z'));
    const world = hooked([['First', 90]], { timezone: 'UTC' });
    const [november] = await plan(world);
    vi.setSystemTime(new Date('2026-11-28T12:00:00Z'));
    measure(world, 'late', { hookUsed: 'First', performanceScore: 90 });
    await plan(world);
    expect(world.opportunities()).toHaveLength(1);

    vi.setSystemTime(new Date('2026-12-02T12:00:00Z'));
    measure(world, 'later', { hookUsed: 'First', performanceScore: 90 });
    const [, december] = await plan(world);

    expect(new Date(String(november.expiresAt))).toEqual(
      new Date('2026-12-01T00:00:00Z'),
    );
    expect(december.sourceRef).not.toBe(november.sourceRef);
  });
});

describe('what a run may spend', () => {
  const dailyOnly = {
    budgetPolicy: undefined,
    dailyCreditBudget: 500,
    weeklyCreditBudget: undefined,
  };

  async function pacing(config: Record<string, unknown>) {
    vi.setSystemTime(new Date('2026-12-02T08:00:00.000Z'));
    const world = createAutopilotWorld({ config });
    world.ledger.month = 500;
    world.ledger.week = 500;
    return world.planning.computeBudgetPacingState(
      await world.strategy(),
      'run-1',
    );
  }

  it('derives the week and month from a daily budget on day two', async () => {
    await expect(pacing(dailyOnly)).resolves.toMatchObject({
      expectedSpendToDate: 1000,
      monthBudget: 15_500,
      monthToDateCreditsUsed: 500,
      remainingDailyBudget: 500,
      remainingMonthlyBudget: 15_000,
      remainingWeeklyBudget: 3000,
    });
  });

  it('keeps explicit limits, including zero', async () => {
    await expect(
      pacing({
        ...dailyOnly,
        budgetPolicy: { monthlyCreditBudget: 0 },
        weeklyCreditBudget: 0,
      }),
    ).resolves.toMatchObject({
      remainingMonthlyBudget: 0,
      remainingWeeklyBudget: 0,
    });
  });

  it('counts what running work holds against the day', async () => {
    const world = createAutopilotWorld();
    world.ledger.day = 20;
    world.ledger.heldToday = 75;

    await expect(
      world.planning.computeBudgetPacingState(await world.strategy(), 'run-1'),
    ).resolves.toMatchObject({ remainingDailyBudget: 5 });
  });

  it("does not select yesterday's opportunity", async () => {
    const world = createAutopilotWorld();
    world.queue({ expiresAt: new Date(Date.now() - 1).toISOString() });
    const strategy = await world.strategy();

    expect(
      world.planning.selectOpportunities(
        strategy,
        await world.planning.refreshOpportunities(strategy),
        await world.planning.computeBudgetPacingState(strategy, 'run-1'),
      ),
    ).toEqual([]);
  });
});
