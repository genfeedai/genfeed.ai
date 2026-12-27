import { randomUUID } from 'node:crypto';
import {
  acceptanceDatabaseUrl,
  silentLogger,
} from '@api/collections/outliers/services/breakout-acceptance.world.fixture';
import { PostGroupContractService } from '@api/collections/post-groups/services/post-group-contract.service';
import { PostGroupPersistenceService } from '@api/collections/post-groups/services/post-group-persistence.service';
import { PostGroupsService } from '@api/collections/post-groups/services/post-groups.service';
import { openPostGenerationWorld } from '@api/collections/posts/services/fixtures/post-generation.world.fixture';
import { openPostPublisher } from '@api/collections/posts/services/fixtures/post-publisher.fixture';
import {
  CredentialPlatform,
  PostCategory,
  PublishApprovalStatus,
  TargetExecutionState,
} from '@genfeedai/contracts';
import {
  ACCOUNT_GENERATION_POST_SOURCE,
  GENERATION_PLACEHOLDER_TEXT,
} from '@genfeedai/contracts/constants';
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
const { DRAFT, FAILED, PUBLISHED, PUBLISHING, SCHEDULED } =
  TargetExecutionState;

/**
 * A placeholder waits in `publishing`, the state of a post that is really being
 * sent. A run may finish its own placeholder and nothing else, and the
 * publisher may send anything but a placeholder.
 */
describe.skipIf(!connectionString)(
  'generation placeholders against PostgreSQL',
  () => {
    const world = openPostGenerationWorld(connectionString);
    const { brandId, credentialId, db, organizationId, posts, userId } = world;
    const publisher = openPostPublisher(world);

    async function createPlaceholder(): Promise<string> {
      const { id } = await posts.create(
        {
          brandId,
          category: PostCategory.TEXT,
          credentialId,
          description: GENERATION_PLACEHOLDER_TEXT,
          // The run, not a release: nothing can be published under it.
          groupId: randomUUID(),
          ingredients: [],
          label: '',
          organizationId,
          platform: CredentialPlatform.TWITTER,
          source: ACCOUNT_GENERATION_POST_SOURCE,
          targetExecutionState: PUBLISHING,
          userId,
        },
        undefined,
        { isGenerationPlaceholder: true },
      );
      return id;
    }
    const approve = (postId: string) =>
      world.approvals.createForCurrentPost({
        actorUserId: userId,
        mode: 'immediate',
        organizationId,
        postId,
        provenance: { surface: 'test' },
      });
    /** Makes the row a post with real content that the customer is sending. */
    async function send(id: string) {
      await db.post.update({
        data: { description: 'Approved text' },
        where: { id },
      });
      return approve(id);
    }
    const read = (id: string) => db.post.findUniqueOrThrow({ where: { id } });
    const finish = (
      id: string,
      outcome: typeof DRAFT | typeof FAILED = DRAFT,
      organization = organizationId,
    ) =>
      posts.finishGenerationPlaceholder(id, organization, {
        ...(outcome === DRAFT ? { description: 'Generated text' } : {}),
        targetExecutionState: outcome,
      });

    beforeAll(world.seed);
    afterAll(world.close);

    it.each([DRAFT, FAILED] as const)(
      'ends its own placeholder as %s',
      async (outcome) => {
        const id = await createPlaceholder();

        const post = await finish(id, outcome);

        expect(post?.targetExecutionState).toBe(outcome);
        expect(await read(id)).toMatchObject({
          description:
            outcome === DRAFT ? 'Generated text' : GENERATION_PLACEHOLDER_TEXT,
          publishApprovalId: null,
          targetExecutionState: outcome,
        });
      },
    );

    const becomes = (data: Record<string, unknown>) => async (id: string) => {
      await db.post.update({ data, where: { id } });
    };
    it.each([
      { name: 'is being sent', change: send, outcome: DRAFT },
      { name: 'is being sent', change: send, outcome: FAILED },
      {
        name: 'has a provider id',
        change: becomes({ externalId: 'provider-1' }),
        outcome: DRAFT,
      },
      {
        name: 'has a provider id',
        change: becomes({ externalId: 'provider-1' }),
        outcome: FAILED,
      },
      {
        name: 'was removed',
        change: becomes({ isDeleted: true }),
        outcome: DRAFT,
      },
      {
        name: 'was already saved',
        change: becomes({ targetExecutionState: DRAFT }),
        outcome: DRAFT,
      },
      {
        name: 'was scheduled',
        change: becomes({ targetExecutionState: SCHEDULED }),
        outcome: FAILED,
      },
      {
        name: 'was published',
        change: becomes({ targetExecutionState: PUBLISHED }),
        outcome: FAILED,
      },
    ] as const)(
      'leaves a post that $name unchanged for outcome $outcome',
      async ({ change, outcome }) => {
        const id = await createPlaceholder();
        await change(id);
        const before = await read(id);

        expect(await finish(id, outcome)).toBeNull();

        expect(await read(id)).toEqual(before);
      },
    );

    it('leaves a placeholder of another organization unchanged', async () => {
      const id = await createPlaceholder();
      const before = await read(id);

      expect(await finish(id, DRAFT, 'another-organization')).toBeNull();

      expect(await read(id)).toEqual(before);
    });

    it('never returns a post to draft that is approved at the same moment', async () => {
      const id = await createPlaceholder();
      let finishing: Promise<unknown> = Promise.resolve();

      await db.$transaction(
        async (tx) => {
          await tx.post.update({
            data: { description: 'Approved text' },
            where: { id },
          });
          await world.approvals.createForCurrentPost({
            actorUserId: userId,
            mode: 'immediate',
            organizationId,
            postId: id,
            provenance: { surface: 'test' },
            transaction: tx,
          });
          // Starts while the approval holds the row and has not committed.
          finishing = finish(id).catch(() => null);
          await vi.waitFor(async () => {
            const [{ waiting }] = await db.$queryRaw<{ waiting: bigint }[]>`
              SELECT count(*) AS waiting FROM pg_stat_activity
              WHERE wait_event_type = 'Lock' AND query LIKE '%FOR UPDATE%'
                AND datname = current_database()`;
            expect(Number(waiting)).toBeGreaterThan(0);
          });
        },
        { timeout: 20_000 },
      );

      expect(await finishing).toBeNull();
      const post = await read(id);
      expect(post).toMatchObject({
        description: 'Approved text',
        targetExecutionState: PUBLISHING,
      });
      expect(post.publishApprovalId).not.toBeNull();
    });

    describe('publisher', () => {
      const contract = new PostGroupContractService();
      const releases = new PostGroupsService(
        world.prisma,
        silentLogger,
        {} as never,
        {} as never,
        world.approvals,
        new PostGroupPersistenceService(world.prisma, contract, {} as never),
        contract,
        {} as never,
        {} as never,
      );
      /** What Schedule and Publish now do first in the app. */
      const addRelease = (id: string) =>
        releases.ensureReleaseForPost(organizationId, userId, id);
      const requestFor = (
        id: string,
        approval: Awaited<ReturnType<typeof approve>>,
      ) => ({
        approvalId: approval.id,
        operationId: approval.operationId,
        organizationId,
        postId: id,
        source: 'publish_now' as const,
        userId,
        versionPinId: approval.artifactVersionPinId,
      });

      beforeEach(() => {
        publisher.sent.length = 0;
      });

      it('does not send a placeholder an earlier version queued', async () => {
        const id = await createPlaceholder();
        await addRelease(id);
        const approval = await approve(id);

        await publisher.run(requestFor(id, approval));

        expect(publisher.sent).toEqual([]);
        expect((await read(id)).targetExecutionState).toBe(PUBLISHING);

        // The run it belongs to still finishes it, and the job stays dead.
        await finish(id);
        await publisher.run(requestFor(id, approval));

        expect(publisher.sent).toEqual([]);
        expect(await read(id)).toMatchObject({
          description: 'Generated text',
          publishApprovalId: null,
          targetExecutionState: DRAFT,
        });
        expect(
          await db.publishApproval.findFirst({
            select: { status: true },
            where: { id: approval.id, organizationId },
          }),
        ).toEqual({ status: PublishApprovalStatus.INVALIDATED });
      });

      async function schedule(id: string) {
        await addRelease(id);
        await posts.patch(
          id,
          { scheduledDate: new Date(), targetExecutionState: SCHEDULED },
          [],
          undefined,
          userId,
        );
        const request = world.publishJobs.find(({ postId }) => postId === id);
        if (!request) throw new Error('Scheduling asked for no publish job');
        return request;
      }

      it('sends a finished post once the customer schedules it', async () => {
        const id = await createPlaceholder();
        await finish(id);

        await publisher.run(await schedule(id));

        expect(publisher.sent).toEqual(['Generated text']);
        expect((await read(id)).targetExecutionState).toBe(PUBLISHED);
      });

      it.each([
        { name: 'a customer wrote', data: { source: null } },
        { name: 'came from another source', data: { source: 'agent' } },
        {
          name: 'a run finished',
          data: { brandedReceiptState: 'ready' },
        },
        {
          name: 'a run finished for review',
          data: { brandedReceiptState: 'needs_review' },
        },
      ])(
        'sends a post that $name with the placeholder text',
        async ({ data }) => {
          const id = await createPlaceholder();
          await finish(id);
          await db.post.update({
            data: { ...data, description: GENERATION_PLACEHOLDER_TEXT },
            where: { id },
          });

          // Publish now: the post waits in PUBLISHING, as a placeholder does.
          await addRelease(id);
          await db.post.update({
            data: { targetExecutionState: PUBLISHING },
            where: { id },
          });
          await publisher.run(requestFor(id, await approve(id)));

          expect(publisher.sent).toEqual([GENERATION_PLACEHOLDER_TEXT]);
          expect((await read(id)).targetExecutionState).toBe(PUBLISHED);
        },
      );

      it('sends a finished post whose receipt was never linked', async () => {
        const id = await createPlaceholder();
        await finish(id);
        await addRelease(id);
        await db.post.update({
          data: { targetExecutionState: PUBLISHING },
          where: { id },
        });

        await publisher.run(requestFor(id, await approve(id)));

        expect(publisher.sent).toEqual(['Generated text']);
      });

      it('sends a scheduled post with the placeholder text', async () => {
        const id = await createPlaceholder();
        await finish(id);
        await posts.patch(id, { description: GENERATION_PLACEHOLDER_TEXT }, []);

        await publisher.run(await schedule(id));

        expect(publisher.sent).toEqual([GENERATION_PLACEHOLDER_TEXT]);
      });

      it('does not send a retried placeholder whose last try has a receipt', async () => {
        const id = await createPlaceholder();
        await db.post.update({
          data: { brandedReceiptState: 'failed' },
          where: { id },
        });
        await addRelease(id);

        await publisher.run(requestFor(id, await approve(id)));

        expect(publisher.sent).toEqual([]);
      });
    });
  },
);
