import {
  acceptanceDatabaseUrl,
  silentLogger,
} from '@api/collections/outliers/services/breakout-acceptance.world.fixture';
import type { PostDocument } from '@api/collections/posts/post.schema';
import { openPostGenerationWorld } from '@api/collections/posts/services/fixtures/post-generation.world.fixture';
import { PostThreadGenerationService } from '@api/collections/posts/services/post-thread-generation.service';
import {
  ActivityKey,
  CredentialPlatform,
  PostCategory,
  Status,
  TargetExecutionState,
} from '@genfeedai/contracts';
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

vi.unmock('@genfeedai/prisma');
vi.unmock('@prisma/adapter-pg');

const connectionString = acceptanceDatabaseUrl();

/**
 * A thread expansion runs after the request has answered, so the rows it leaves
 * are the only result the user gets. The real posts service and activity
 * recorder write them here; only the brand brief, the model and the live
 * connection are stand-ins.
 */
describe.skipIf(!connectionString)(
  'thread expansion against PostgreSQL',
  () => {
    const world = openPostGenerationWorld(connectionString);
    const {
      brandId,
      credentialId,
      db,
      identity,
      organizationId,
      posts,
      recorder,
      userId,
    } = world;

    type LiveUpdate = {
      data: { error?: string; notice?: string; status: string };
      path: string;
      target: unknown;
    };
    let liveUpdates: LiveUpdate[];
    let brief: Record<string, unknown>;
    let complete: () => Promise<string>;
    let service: PostThreadGenerationService;
    let original: PostDocument;

    const answer = (...replies: unknown[]) => {
      complete = async () => JSON.stringify(replies);
    };
    const createPost = (order: number, parentId?: string) =>
      posts.create({
        brandId,
        category: PostCategory.TEXT,
        credentialId,
        description: parentId ? 'Generating...' : 'Original post',
        ingredients: [],
        label: '',
        order,
        organizationId,
        parentId,
        platform: CredentialPlatform.TWITTER,
        targetExecutionState: parentId
          ? TargetExecutionState.PUBLISHING
          : TargetExecutionState.DRAFT,
        userId,
      });
    async function createReplies(count: number): Promise<PostDocument[]> {
      const replies: PostDocument[] = [];
      for (let order = 1; order <= count; order++) {
        replies.push(await createPost(order, original.id));
      }
      return replies;
    }
    const expand = (replies: PostDocument[]) =>
      service.expandThread(
        original,
        replies,
        { count: replies.length + 1 },
        identity,
        { modelKey: 'openai/saved' },
      );
    const storedReplies = () =>
      db.post.findMany({
        orderBy: { order: 'asc' },
        select: {
          brandedReceiptState: true,
          description: true,
          label: true,
          targetExecutionState: true,
        },
        where: { organizationId, parentId: original.id },
      });
    /** The run's own activity: one row, its result kept as JSON in `data`. */
    const storedActivities = async () =>
      (await db.activity.findMany({ where: { organizationId } }))
        .map(({ data }) => data as { key: string; value: string })
        .map(({ key, value }) => ({ key, value: JSON.parse(value) }));
    const updatesFor = (post: PostDocument) =>
      liveUpdates
        .filter(({ path }) => path.includes(post.id))
        .map(({ data }) => data);

    beforeAll(world.seed);
    afterAll(world.close);

    beforeEach(async () => {
      await db.activity.deleteMany({ where: { organizationId } });
      liveUpdates = [];
      brief = { id: 'brief' };
      answer('Reply one', 'Reply two');
      original = await createPost(0);
      service = new PostThreadGenerationService(
        recorder,
        {
          formatBriefWithinBudget: () => 'Dry, concrete, no hashtags.',
          resolveTextBrief: async () => brief,
        } as never,
        silentLogger,
        posts,
        {
          buildPrompt: async (_model: string, input: unknown) => ({ input }),
        } as never,
        { generateTextCompletionSync: () => complete() } as never,
        { getRenderedPrompt: async () => 'Expand this thread' } as never,
        {
          emit: async (
            path: string,
            data: LiveUpdate['data'],
            target: unknown,
          ) => {
            liveUpdates.push({ data, path, target });
          },
        } as never,
      );
    });

    it('stores each reply in its place as a draft and tells the brand', async () => {
      const replies = await createReplies(2);

      await expand(replies);

      expect(await storedReplies()).toMatchObject([
        {
          description: 'Reply one',
          label: 'Reply one',
          targetExecutionState: TargetExecutionState.DRAFT,
        },
        {
          description: 'Reply two',
          label: 'Reply two',
          targetExecutionState: TargetExecutionState.DRAFT,
        },
      ]);
      expect(liveUpdates).toMatchObject(
        replies.map(() => ({
          data: { status: Status.COMPLETED },
          target: { brandId, organizationId },
        })),
      );
    });

    it('records one activity for the whole thread, not one per reply', async () => {
      await expand(await createReplies(2));

      expect(await storedActivities()).toEqual([
        {
          key: ActivityKey.POST_GENERATED,
          value: {
            completedCount: 2,
            originalPostId: original.id,
            resultId: original.id,
            totalCount: 2,
          },
        },
      ]);
    });

    it.each([
      {
        brand: 'could not be read',
        fallback: { receipts: { brandOs: 'none', fallback: 'default_packs' } },
        notice: expect.stringContaining("Genfeed's default style"),
        state: 'needs_review',
      },
      {
        brand: 'were used',
        fallback: { id: 'brief' },
        notice: undefined,
        state: null,
      },
    ])(
      'stores the review state $state when the brand rules $brand',
      async ({ fallback, notice, state }) => {
        brief = fallback;
        const replies = await createReplies(2);

        await expand(replies);

        const stored = await storedReplies();
        expect(stored.map((reply) => reply.brandedReceiptState)).toEqual([
          state,
          state,
        ]);
        expect(updatesFor(replies[0])[0]?.notice).toEqual(notice);
      },
    );

    it.each<{ name: string; replies: unknown[] }>([
      { name: 'too long for X', replies: ['One', 'a'.repeat(300), 'Three'] },
      { name: 'not text', replies: ['One', { text: 'malformed' }, 'Three'] },
    ])(
      'fails only the reply that is $name and keeps the others in place',
      async ({ replies: answers }) => {
        answer(...answers);
        const replies = await createReplies(3);

        await expand(replies);

        expect(await storedReplies()).toMatchObject([
          {
            description: 'One',
            targetExecutionState: TargetExecutionState.DRAFT,
          },
          {
            description: 'Generating...',
            targetExecutionState: TargetExecutionState.FAILED,
          },
          {
            description: 'Three',
            targetExecutionState: TargetExecutionState.DRAFT,
          },
        ]);
        expect(updatesFor(replies[1])).toMatchObject([
          { status: Status.FAILED },
        ]);
        expect(await storedActivities()).toMatchObject([
          {
            key: ActivityKey.POST_FAILED,
            value: { completedCount: 2, totalCount: 3 },
          },
        ]);
      },
    );

    it('fails the replies the model did not write', async () => {
      answer('Only reply');

      await expand(await createReplies(3));

      expect(
        (await storedReplies()).map((reply) => reply.targetExecutionState),
      ).toEqual([
        TargetExecutionState.DRAFT,
        TargetExecutionState.FAILED,
        TargetExecutionState.FAILED,
      ]);
    });

    it('finishes the other replies when one was removed meanwhile', async () => {
      const replies = await createReplies(2);
      await db.post.delete({ where: { id: replies[0].id } });

      await expand(replies);

      expect(await storedReplies()).toMatchObject([
        {
          description: 'Reply two',
          targetExecutionState: TargetExecutionState.DRAFT,
        },
      ]);
      expect(updatesFor(replies[0])).toEqual([]);
      expect(await storedActivities()).toMatchObject([
        { value: { completedCount: 1, totalCount: 2 } },
      ]);
    });

    it('fails every reply and the activity when the model call fails', async () => {
      complete = async () => {
        throw new Error('provider unavailable');
      };
      const replies = await createReplies(2);
      // The first cleanup write has no row to change; the second must still run.
      await db.post.delete({ where: { id: replies[0].id } });

      await expand(replies);

      expect(await storedReplies()).toMatchObject([
        { targetExecutionState: TargetExecutionState.FAILED },
      ]);
      expect(updatesFor(replies[1])).toEqual([
        { error: 'provider unavailable', status: Status.FAILED },
      ]);
      expect(await storedActivities()).toEqual([
        {
          key: ActivityKey.POST_FAILED,
          value: { error: 'provider unavailable' },
        },
      ]);
    });

    it.each(['record', 'update'] as const)(
      'leaves no reply generating when the activity %s fails',
      async (write) => {
        complete = async () => {
          throw new Error('provider down');
        };
        const failing = vi
          .spyOn(recorder, write)
          .mockRejectedValueOnce(new Error('activity store down'));

        await expand(await createReplies(2));
        failing.mockRestore();

        expect(
          (await storedReplies()).map((reply) => reply.targetExecutionState),
        ).toEqual([TargetExecutionState.FAILED, TargetExecutionState.FAILED]);
      },
    );
  },
);
