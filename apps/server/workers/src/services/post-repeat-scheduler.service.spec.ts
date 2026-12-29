import {
  createInMemoryPrisma,
  type Row,
} from '@api/shared/testing/in-memory-tables';
import { uniqueViolation } from '@api/shared/testing/unique-violation.fixture';
import {
  CredentialPlatform,
  PostCategory,
  PostVisibility,
  TargetExecutionState,
} from '@genfeedai/contracts';
import { createMockLogger } from '@libs/logger/logger.mock';
import { PostRepeatSchedulerService } from '@workers/services/post-repeat-scheduler.service';
import {
  createApprovals,
  createPostTables,
} from '@workers/services/recurring-posts.testing';

const ORG = 'organization-1';

/**
 * The scheduler on stored posts. `run` hands it the post as stored right now,
 * as the finalization that calls it does.
 */
function createWorld(columns: Row = {}, children: Row[] = []) {
  const tables = createPostTables();
  const posts = tables.table('post');
  const reader = createInMemoryPrisma(tables) as {
    post: { findFirst: (args: Row) => Promise<Row | null> };
  };
  const workflows: Row[] = [];
  const approvals = createApprovals(tables);
  const world = {
    isRecurringRelease: false,
    onCreate: (_post: Row): void => {},
    onPatch: (): void => {},
  };
  const source = tables.insert('post', {
    brandId: 'brand-1',
    category: PostCategory.TEXT,
    credentialId: 'credential-1',
    description: 'Repeat me',
    id: 'post-1',
    ingredients: ['ingredient-1'],
    isRepeat: true,
    label: 'Repeated post',
    maxRepeats: 5,
    organizationId: ORG,
    parentId: null,
    platform: CredentialPlatform.TWITTER,
    repeatCount: 0,
    repeatFrequency: 'daily',
    repeatInterval: 1,
    scheduledDate: new Date(2026, 6, 20, 10),
    tags: ['repeat'],
    timezone: 'America/New_York',
    userId: 'user-1',
    ...columns,
  });
  const service = new PostRepeatSchedulerService(
    createMockLogger(),
    {
      create: async (post: Row) => {
        world.onCreate(post);
        return tables.insert('post', post);
      },
      findOne: (where: Row) => reader.post.findFirst({ where }),
      patch: async (id: string, changes: Row) => {
        world.onPatch();
        const post = posts.find((row) => row.id === id);
        if (!post) throw new Error(`No post ${id}`);
        return Object.assign(post, changes);
      },
    } as never,
    {
      createForCurrentPost: approvals.approve,
      readApproverId: approvals.readApprover,
    } as never,
    {
      runWorkflow: async (workflow: Row) => {
        workflows.push(workflow);
      },
    } as never,
    { shouldMaterialize: async () => world.isRecurringRelease } as never,
  );
  return Object.assign(world, {
    approvals,
    /** Everything stored next to the source: repeats, then their replies. */
    copies: () => posts.filter((post) => post !== source),
    run: (options = {}) =>
      service.scheduleNextRepeat(
        { ...structuredClone(source), children } as never,
        'finalization',
        options,
      ),
    source,
    tables,
    workflows,
  });
}

const strictly = { rethrowFailures: true };

describe('PostRepeatSchedulerService', () => {
  it.each([
    ['daily', { repeatInterval: 2 }, new Date(2026, 6, 22, 10)],
    [
      'weekly',
      { repeatDaysOfWeek: [5, 3], repeatInterval: 1 },
      new Date(2026, 6, 22, 10),
    ],
    [
      'weekly',
      { repeatDaysOfWeek: [1], repeatInterval: 1 },
      new Date(2026, 6, 27, 10),
    ],
    ['weekly', { repeatInterval: 2 }, new Date(2026, 7, 3, 10)],
    ['monthly', { repeatInterval: 2 }, new Date(2026, 8, 20, 10)],
    ['yearly', { repeatInterval: 1 }, new Date(2027, 6, 20, 10)],
  ])(
    'stores the next %s repeat (%o)',
    async (repeatFrequency, columns, scheduledDate) => {
      const world = createWorld({ repeatFrequency, ...columns });

      await world.run();

      expect(world.copies()).toEqual([
        expect.objectContaining({
          brandId: 'brand-1',
          credentialId: 'credential-1',
          description: 'Repeat me',
          ingredients: ['ingredient-1'],
          isRepeat: true,
          organizationId: ORG,
          originalPostId: 'post-1',
          platform: CredentialPlatform.TWITTER,
          repeatCount: 1,
          repeatFrequency,
          scheduledDate,
          targetExecutionState: TargetExecutionState.SCHEDULED,
          timezone: 'America/New_York',
          userId: 'user-1',
          visibility: PostVisibility.PUBLIC,
        }),
      ]);
      expect(world.source.repeatCount).toBe(1);
    },
  );

  it.each([
    ['whoever approved its source', 'approver-1', 'approver-1'],
    ['its author when nobody is on record', undefined, 'user-1'],
  ])('approves a repeat in the name of %s', async (_, approver, expected) => {
    const world = createWorld({ repeatCount: 1 });
    if (approver)
      world.tables.insert('publishApproval', {
        actorUserId: approver,
        organizationId: ORG,
        postId: 'post-1',
      });

    await world.run();

    const [repeat] = world.copies();
    expect(world.tables.table('publishApproval').at(-1)).toMatchObject({
      actorUserId: expected,
      mode: 'scheduled',
      organizationId: ORG,
      postId: repeat.id,
      provenance: {
        occurrenceIndex: 2,
        sourcePostId: 'post-1',
        surface: 'legacy-repeat',
      },
    });
  });

  it('keeps the campaign, agent thread and media on a repeat and its replies', async () => {
    const world = createWorld(
      {
        agentContextSource: 'explicit',
        agentContextVersion: 1,
        agentThreadId: 'thread-1',
        campaignId: 'campaign-1',
      },
      [
        {
          category: PostCategory.TEXT,
          description: 'First reply',
          id: 'reply-1',
          ingredients: [{ id: 'ingredient-2' }],
          order: 1,
        },
      ],
    );

    await world.run();

    const [repeat, reply] = world.copies();
    for (const copy of [repeat, reply])
      expect(copy).toMatchObject({
        agentThreadId: 'thread-1',
        campaignId: 'campaign-1',
        scheduledDate: new Date(2026, 6, 21, 10),
      });
    expect(reply).toMatchObject({
      description: 'First reply',
      ingredients: ['ingredient-2'],
      order: 1,
      originalPostId: 'reply-1',
      parentId: repeat.id,
    });
  });

  it.each([
    ['the last repeat is used up', { maxRepeats: 3, repeatCount: 2 }, 3],
    ['the end date has passed', { repeatEndDate: new Date('2000-01-01') }, 1],
    ['the frequency is unknown', { repeatFrequency: 'invalid' }, 1],
  ])('counts the post and stops when %s', async (_, columns, repeatCount) => {
    const world = createWorld(columns);

    await world.run(strictly);

    expect(world.source.repeatCount).toBe(repeatCount);
    expect(world.copies()).toEqual([]);
    expect(world.tables.table('publishApproval')).toEqual([]);
  });

  it.each([
    ['does not repeat', { isRepeat: false }],
    // Each YouTube upload needs a member to approve it.
    ['goes to YouTube', { platform: CredentialPlatform.YOUTUBE }],
  ])('leaves a post alone that %s', async (_, columns) => {
    const world = createWorld(columns);

    await world.run(strictly);

    expect(world.copies()).toEqual([]);
    expect(world.source.repeatCount).toBe(0);
  });

  it('copies the other replies when one fails, then adds only the missing one', async () => {
    const world = createWorld({}, [
      { description: 'First', id: 'reply-1', order: 1 },
      { description: 'Second', id: 'reply-2', order: 2 },
    ]);
    world.onCreate = ({ description }) => {
      if (description === 'First') throw new Error('reply one failed');
    };

    await expect(world.run(strictly)).rejects.toThrow('reply one failed');

    const texts = () => world.copies().map((post) => post.description);
    expect(texts()).toEqual(['Repeat me', 'Second']);
    expect(world.source.repeatCount).toBe(0);

    world.onCreate = () => {};
    await world.run(strictly);
    expect(texts()).toEqual(['Repeat me', 'Second', 'First']);
    expect(world.source.repeatCount).toBe(1);
  });

  it.each([
    [
      'its approval',
      (world: ReturnType<typeof createWorld>, step: () => void) => {
        world.approvals.onApprove = step;
      },
    ],
    [
      'the counter',
      (world: ReturnType<typeof createWorld>, step: () => void) => {
        world.onPatch = step;
      },
    ],
  ])(
    'finishes the same repeat after %s could not be saved',
    async (_, breakStep) => {
      const world = createWorld();
      breakStep(world, () => {
        throw new Error('database unavailable');
      });

      // Without `rethrowFailures` the publish that called it goes on.
      await expect(world.run()).resolves.toBeUndefined();
      await expect(world.run(strictly)).rejects.toThrow('database unavailable');
      expect(world.source.repeatCount).toBe(0);

      breakStep(world, () => {});
      await world.run(strictly);
      // A replay after success finds the repeat and adds nothing.
      await world.run(strictly);

      expect(world.copies()).toHaveLength(1);
      expect(world.source.repeatCount).toBe(1);
    },
  );

  it('uses the repeat another worker stored at the same moment', async () => {
    const world = createWorld();
    world.onCreate = (post) => {
      world.onCreate = () => {};
      world.tables.insert('post', { ...post, id: 'other-worker' });
      throw uniqueViolation();
    };

    await world.run(strictly);

    expect(world.copies().map(({ id }) => id)).toEqual(['other-worker']);
    expect(world.tables.table('publishApproval')).toEqual([
      expect.objectContaining({ postId: 'other-worker' }),
    ]);
  });

  it.each([{ organizationId: null }, { userId: null }])(
    'stores nothing without an owner to approve it (%o)',
    async (columns) => {
      const world = createWorld(columns);

      await expect(world.run(strictly)).rejects.toThrow(
        'requires organization and user',
      );
      expect(world.copies()).toEqual([]);
    },
  );

  it.each([true, false])(
    'expands a release that recurs (%s) through its workflow',
    async (isRecurringRelease) => {
      const world = createWorld({ groupId: 'release-1', isRepeat: false });
      world.isRecurringRelease = isRecurringRelease;

      await world.run(strictly);

      expect(world.workflows).toEqual(
        isRecurringRelease
          ? [
              expect.objectContaining({
                canonicalId: 'evergreen.release.expand',
                inputValues: {
                  groupId: 'release-1',
                  organizationId: ORG,
                  sourcePostId: 'post-1',
                },
                organizationId: ORG,
              }),
            ]
          : [],
      );
    },
  );
});
