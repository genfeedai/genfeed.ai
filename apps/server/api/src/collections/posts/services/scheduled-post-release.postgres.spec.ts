import { randomUUID } from 'node:crypto';
import { scheduleAutopilotTextTargets } from '@api/collections/agent-strategies/services/agent-strategy-text-publish.util';
import { publishAutopilotThread } from '@api/collections/agent-strategies/services/agent-strategy-thread-publish.util';
import {
  acceptanceDatabaseUrl,
  silentLogger,
} from '@api/collections/outliers/services/breakout-acceptance.world.fixture';
import { PostGroupContractService } from '@api/collections/post-groups/services/post-group-contract.service';
import { PostGroupPersistenceService } from '@api/collections/post-groups/services/post-group-persistence.service';
import { PostGroupsService } from '@api/collections/post-groups/services/post-groups.service';
import { PostsController } from '@api/collections/posts/controllers/posts.controller';
import { openPostGenerationWorld } from '@api/collections/posts/services/fixtures/post-generation.world.fixture';
import { openPostPublisher } from '@api/collections/posts/services/fixtures/post-publisher.fixture';
import { PostRetryService } from '@api/collections/posts/services/post-retry.service';
import { WorkflowTrendPublishExecutorRegistrarService } from '@api/collections/workflows/services/workflow-trend-publish-executor-registrar.service';
import { PostLifecycleService } from '@api/post-lifecycle/post-lifecycle.service';
import {
  CredentialPlatform,
  PostCategory,
  PostFormat,
  PostProviderPublishReceiptStatus,
  PublishApprovalStatus,
  TargetExecutionState,
} from '@genfeedai/contracts';
import { SCHEDULED_POST_MISSED_AFTER_SECONDS } from '@genfeedai/contracts/api-types/contracts/scheduler.contract';
import {
  ACCOUNT_GENERATION_POST_SOURCE,
  GENERATION_PLACEHOLDER_TEXT,
} from '@genfeedai/contracts/constants';
import {
  createExecutableActionNode,
  type INodeExecutor,
  type NodeExecutor,
  WorkflowEngine,
} from '@genfeedai/workflows/engine';
import {
  SCHEDULED_POST_MISSED_CODE,
  SCHEDULED_POST_MISSED_MESSAGE,
  SCHEDULED_POST_RELEASE_UNAVAILABLE_MESSAGE,
} from '@workers/services/scheduled-post.constants';
import {
  claimProviderPublishAttempt,
  occurrenceScope,
  reserveProviderPublishAttempt,
} from '@workers/services/scheduled-post-provider-receipt.util';
import {
  afterAll,
  afterEach,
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
const { CANCELLED, DRAFT, FAILED, PUBLISHED, PUBLISHING, SCHEDULED } =
  TargetExecutionState;
const platform = CredentialPlatform.TWITTER;

/** Posts can share a group id that no release has: they are still sent. */
describe.skipIf(!connectionString)(
  'scheduled posts and their release against PostgreSQL',
  () => {
    const world = openPostGenerationWorld(connectionString);
    const publisher = openPostPublisher(world);
    const { brandId, credentialId, db, organizationId, posts, userId } = world;
    const contract = new PostGroupContractService();
    const releases = new PostGroupsService(
      world.prisma,
      silentLogger,
      {} as never,
      new PostLifecycleService(world.prisma, silentLogger),
      world.approvals,
      new PostGroupPersistenceService(world.prisma, contract, {} as never),
      contract,
      {} as never,
      {} as never,
    );
    const findCredential = ({ id }: { id: string }) =>
      db.credential.findFirst({ where: { id, organizationId } });
    const controller = new PostsController(
      world.recorder,
      { findOne: findCredential } as never,
      { findOne: async () => null } as never,
      { verifyQuota: async () => undefined } as never,
      {} as never,
      posts,
      silentLogger,
    );
    const retries = new PostRetryService(posts, {
      acquireOwnedClaim: async () => 'claimed',
      releaseOwnedClaim: async () => true,
    } as never);
    const user = { ...world.identity, id: userId } as never;
    const request = { headers: {}, query: {} } as never;
    const strategy = { brandId, id: 'strategy', organizationId } as never;

    beforeAll(world.seed);
    afterAll(world.close);
    beforeEach(() => {
      publisher.sent.length = 0;
      publisher.hooks.duringSend = undefined;
      publisher.hooks.isAbsenceKnown = undefined;
    });

    const read = (id: string) => db.post.findUniqueOrThrow({ where: { id } });
    const createDraft = (extra: Record<string, unknown> = {}) =>
      posts.create({
        brandId,
        category: PostCategory.TEXT,
        credentialId,
        description: `Text ${randomUUID()}`,
        ingredients: [],
        label: '',
        organizationId,
        platform,
        targetExecutionState: DRAFT,
        userId,
        ...extra,
      } as never);
    const schedule = (id: string, scheduledDate = new Date()) =>
      posts.patch(
        id,
        { scheduledDate, targetExecutionState: SCHEDULED },
        [],
        undefined,
        userId,
      );
    /** Runs the publish job the post asked for last. */
    async function publish(id: string) {
      const job = world.publishJobs
        .filter(({ postId }) => postId === id)
        .at(-1);
      if (!job) throw new Error('Scheduling asked for no publish job');
      await publisher.run(job);
    }
    const targetFor = (caption: string) => ({
      caption,
      credentialId,
      platform,
    });

    async function runPublishNode(caption: string): Promise<string> {
      const engine = new WorkflowEngine();
      new WorkflowTrendPublishExecutorRegistrarService(
        {
          buildPostLabel: (text: string) => text,
          extractPublishIngredientIds: () => [],
          wrapEngineExecutor:
            (executor: INodeExecutor) =>
            async (...[node, inputs, context]: Parameters<NodeExecutor>) =>
              (await executor.execute({ context, inputs, node })).data,
        } as never,
        { get: () => undefined } as never,
        silentLogger,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        posts,
        { resolveTargets: async () => [targetFor(caption)] } as never,
      ).register(engine);
      const result = await engine.getExecutor('genfeedAction')?.(
        createExecutableActionNode({
          actionId: 'publish',
          id: 'publish',
          label: 'Publish',
          parameters: {
            caption,
            platforms: [platform],
            schedule: { datetime: new Date().toISOString(), type: 'scheduled' },
          },
        }),
        new Map([['brand', brandId]]),
        {
          organizationId,
          runId: 'run',
          userId,
          workflowId: 'workflow',
          workflowVersionId: 'version',
        },
      );
      return (result as { postIds: string[] }).postIds[0];
    }

    /** Every way a post is scheduled under a group id that is no release. */
    const routes: Record<string, (text: string) => Promise<string>> = {
      'PATCH /posts/:id': async (description) => {
        const { id } = await createDraft({
          description,
          groupId: randomUUID(),
        });
        await controller.patch(request, user, id, {
          scheduledDate: new Date(),
          targetExecutionState: SCHEDULED,
        } as never);
        return id;
      },
      'POST /posts with a group id': async (description) => {
        await controller.create(request, user, {
          credentialId,
          description,
          groupId: randomUUID(),
          ingredients: [],
          label: '',
          scheduledDate: new Date(),
          targetExecutionState: SCHEDULED,
        } as never);
        const post = await db.post.findFirstOrThrow({
          where: { description, organizationId },
        });
        return post.id;
      },
      'a workflow publish step with a slot': runPublishNode,
      'an autopilot text post': async (description) => {
        const draft = await createDraft({ description });
        const [id] = await scheduleAutopilotTextTargets(posts, {
          brandId,
          draft,
          draftId: draft.id,
          groupId: randomUUID(),
          organizationId,
          strategy,
          targets: [targetFor(description)],
          userId,
        });
        return id;
      },
      'an autopilot thread': async (description) => {
        const { id } = await createDraft({
          description,
          format: PostFormat.THREAD,
        });
        await publishAutopilotThread(
          {
            autonomousPublishPolicy: {
              resolveForTarget: async () => ({ result: {} }),
              scheduleWithinPostCaps: async (
                _scope: unknown,
                policy: unknown,
                _resolve: unknown,
                run: () => Promise<unknown>,
              ) => ({ policy, scheduled: await run() }),
            },
            postAccountFanoutService: {
              resolveDefaultTarget: async () => targetFor(description),
            },
            postsService: posts,
          } as never,
          {
            draftId: id,
            platform,
            qualityScore: 1,
            segments: [description],
            strategy,
            userId,
          } as never,
        );
        return id;
      },
      'batch scheduling': async (text) => {
        const { id } = await createDraft({
          description: text,
          groupId: randomUUID(),
        });
        await posts.batchSchedule(
          [
            { postId: id, scheduledDate: new Date().toISOString(), text },
          ] as never,
          organizationId,
          { credentialId, platform } as never,
          userId,
        );
        return id;
      },
    };
    it.each(Object.entries(routes))(
      'sends a post scheduled by %s once',
      async (_name, scheduleBy) => {
        const text = `Text ${randomUUID()}`;
        const id = await scheduleBy(text);
        const { groupId } = await read(id);
        expect(groupId).not.toBeNull();
        expect(
          await db.postGroup.count({ where: { id: groupId as string } }),
        ).toBe(0);

        await publish(id);
        // The sweep can ask again before it sees the result.
        await publish(id).catch(() => undefined);

        expect(publisher.sent).toEqual([text]);
        expect((await read(id)).targetExecutionState).toBe(PUBLISHED);
      },
    );

    describe('a release that is gone', () => {
      async function scheduleInRelease() {
        const { id } = await createDraft();
        const release = await releases.ensureReleaseForPost(
          organizationId,
          userId,
          id,
        );
        await schedule(id);
        return { id, releaseId: release.id };
      }

      it.each(['deleted', 'of another organization'])(
        'does not send a post whose release is %s, and shows why',
        async (kind) => {
          const { id, releaseId } = await scheduleInRelease();
          if (kind === 'deleted') {
            await db.postGroup.update({
              data: { isDeleted: true },
              where: { id: releaseId },
            });
          } else {
            const other = `other-${randomUUID()}`;
            await db.organization.create({
              data: { id: other, label: other, slug: other, userId },
            });
            await db.postGroup.update({
              data: { brandId: null, organizationId: other },
              where: { id: releaseId },
            });
          }

          await publish(id);

          expect(publisher.sent).toEqual([]);
          expect(await read(id)).toMatchObject({
            targetError: {
              message: SCHEDULED_POST_RELEASE_UNAVAILABLE_MESSAGE,
            },
            targetExecutionState: FAILED,
          });
        },
      );

      it('stores a post as published when its release goes while it is sent', async () => {
        const { id, releaseId } = await scheduleInRelease();
        publisher.hooks.duringSend = () =>
          db.postGroup.update({
            data: { isDeleted: true },
            where: { id: releaseId },
          });

        await publish(id);
        await publish(id).catch(() => undefined);

        expect(publisher.sent).toHaveLength(1);
        const post = await read(id);
        expect(post.targetExecutionState).toBe(PUBLISHED);
        expect(post.externalId).not.toBeNull();
      });

      it('does not send a post whose release was cancelled', async () => {
        const { id, releaseId } = await scheduleInRelease();
        await releases.cancel(organizationId, userId, releaseId);

        await publish(id).catch(() => undefined);

        expect(publisher.sent).toEqual([]);
        expect((await read(id)).targetExecutionState).toBe(CANCELLED);
      });
    });

    describe('a post that missed its time', () => {
      const ago = (seconds: number) => new Date(Date.now() - seconds * 1000);
      async function createOverdue(seconds: number, extra = {}) {
        const { id } = await createDraft({ groupId: randomUUID(), ...extra });
        await schedule(id, ago(seconds));
        return id;
      }
      const LATE = SCHEDULED_POST_MISSED_AFTER_SECONDS + 60;

      it('is not sent and tells the person what to do', async () => {
        const id = await createOverdue(LATE);

        await publish(id);

        expect(publisher.sent).toEqual([]);
        expect(await read(id)).toMatchObject({
          targetError: {
            code: SCHEDULED_POST_MISSED_CODE,
            message: SCHEDULED_POST_MISSED_MESSAGE,
          },
          targetExecutionState: FAILED,
        });
      });

      it('is sent once the person retries it', async () => {
        const id = await createOverdue(LATE);
        await publish(id);

        await retries.retryPost(id, organizationId, userId);
        await publish(id);

        expect(publisher.sent).toHaveLength(1);
        expect((await read(id)).targetExecutionState).toBe(PUBLISHED);
      });

      it('can be retried when an earlier attempt left its approval executing', async () => {
        const id = await createOverdue(LATE);
        const { publishApprovalId } = await read(id);
        await db.publishApproval.update({
          data: {
            status: PublishApprovalStatus.EXECUTING,
            updatedAt: ago(LATE),
          },
          where: { id: publishApprovalId as string },
        });
        await publish(id);
        expect(publisher.sent).toEqual([]);
        expect((await read(id)).targetExecutionState).toBe(FAILED);

        await retries.retryPost(id, organizationId, userId);
        await publish(id);

        expect(publisher.sent).toHaveLength(1);
      });

      it('is sent at its new time once the person schedules it again', async () => {
        const id = await createOverdue(LATE);
        await publish(id);

        await schedule(id);
        await publish(id);

        expect(publisher.sent).toHaveLength(1);
      });

      it('is still sent when it is only a little late', async () => {
        const id = await createOverdue(
          SCHEDULED_POST_MISSED_AFTER_SECONDS - 60,
        );

        await publish(id);

        expect(publisher.sent).toHaveLength(1);
      });

      it('is still sent when it was tried a moment ago', async () => {
        const id = await createOverdue(LATE);
        await db.post.update({
          data: { lastAttemptAt: ago(120) },
          where: { id },
        });

        await publish(id);

        expect(publisher.sent).toHaveLength(1);
      });

      describe('and was left behind by an earlier version', () => {
        const DAY = 24 * 60 * 60;
        const { ATTEMPTING, UNCERTAIN } = PostProviderPublishReceiptStatus;
        afterEach(() => {
          vi.useRealTimers();
        });

        /** Every sweep took the approval again and never gave it back. */
        async function createStuck(fields: object = {}) {
          const id = await createOverdue(DAY);
          const post = await db.post.update({ data: fields, where: { id } });
          await db.publishApproval.update({
            data: {
              status: PublishApprovalStatus.EXECUTING,
              updatedAt: ago(4 * 60),
            },
            where: { id: post.publishApprovalId as string },
          });
          return post;
        }
        const addReceipt = (post: { id: string }, status: string) =>
          db.postProviderPublishReceipt.create({
            data: {
              ...occurrenceScope(post as never),
              attemptStartedAt: ago(DAY),
              attemptToken: 'token',
              leaseRenewedAt: ago(DAY),
              status,
              workflowExecutionId: randomUUID(),
            },
          });
        async function sweepFor(id: string, atMinutes = [0, 2, 20, 50, 120]) {
          const now = Date.now();
          vi.useFakeTimers({ toFake: ['Date'] });
          for (const minutes of atMinutes) {
            vi.setSystemTime(now + minutes * 60_000);
            await publish(id);
          }
          expect(publisher.sent).toEqual([]);
          return read(id);
        }
        const missed = {
          targetError: { code: SCHEDULED_POST_MISSED_CODE },
          targetExecutionState: FAILED,
        };

        // What the publisher wrote for such posts before they could be sent:
        // nothing, or a try from when the post was not in a group yet.
        it.each([
          ['was never tried', {}],
          ['was tried a day ago', { lastAttemptAt: ago(DAY - 60) }],
          ['waits as publishing', { targetExecutionState: PUBLISHING }],
        ])('is not sent when it %s', async (_name, fields) => {
          const { id } = await createStuck(fields);

          expect(await sweepFor(id)).toMatchObject(missed);
        });

        const checkedJustNow = {
          lastAttemptAt: ago(120),
          targetExecutionState: PUBLISHING,
        };

        it.each([
          ['a send was never confirmed', checkedJustNow, UNCERTAIN],
          ['the worker stopped while failing it', {}, ATTEMPTING],
        ])(
          'is not sent when %s and the platform has no post',
          async (_name, fields, receipt) => {
            publisher.hooks.isAbsenceKnown = true;
            const post = await createStuck(fields);
            await addReceipt(post, receipt);

            expect(await sweepFor(post.id)).toMatchObject(missed);
          },
        );

        it('stays unconfirmed when the platform cannot tell whether it has the post', async () => {
          const post = await createStuck(checkedJustNow);
          await addReceipt(post, UNCERTAIN);

          expect(await sweepFor(post.id)).toMatchObject({
            targetError: { code: 'publish_outcome_unverified' },
            targetExecutionState: PUBLISHING,
          });
        });

        it('is not sent after a run that stopped right after it reserved the send', async () => {
          publisher.hooks.isAbsenceKnown = true;
          const post = await createStuck();
          await reserveProviderPublishAttempt(
            world.prisma,
            post as never,
            'stopped',
          );

          expect(await sweepFor(post.id, [31, 33, 50])).toMatchObject(missed);
        });

        it('is not sent after a run that stopped right after it took over an unconfirmed send', async () => {
          publisher.hooks.isAbsenceKnown = true;
          const post = await createStuck(checkedJustNow);
          const { id: receiptId } = await addReceipt(post, UNCERTAIN);
          await claimProviderPublishAttempt(
            world.prisma,
            post as never,
            { attemptToken: 'token', receiptId, status: UNCERTAIN },
            'stopped',
          );

          expect(await sweepFor(post.id, [31, 33, 50])).toMatchObject(missed);
        });
      });

      it('is sent late, as before, when it has a release', async () => {
        const { id } = await createDraft();
        await releases.ensureReleaseForPost(organizationId, userId, id);
        await schedule(id, ago(LATE));

        await publish(id);

        expect(publisher.sent).toHaveLength(1);
      });
    });

    it('never sends a placeholder a generation run has not written', async () => {
      const { id } = await posts.create(
        {
          brandId,
          category: PostCategory.TEXT,
          credentialId,
          description: GENERATION_PLACEHOLDER_TEXT,
          groupId: randomUUID(),
          ingredients: [],
          label: '',
          organizationId,
          platform,
          source: ACCOUNT_GENERATION_POST_SOURCE,
          targetExecutionState: PUBLISHING,
          userId,
        },
        undefined,
        { isGenerationPlaceholder: true },
      );
      // An earlier version approved and queued it.
      const approval = await world.approvals.createForCurrentPost({
        actorUserId: userId,
        mode: 'immediate',
        organizationId,
        postId: id,
        provenance: { surface: 'test' },
      });

      await publisher
        .run({
          approvalId: approval.id,
          operationId: approval.operationId,
          organizationId,
          postId: id,
          source: 'publish_now',
          userId,
          versionPinId: approval.artifactVersionPinId,
        })
        .catch(() => undefined);

      expect(publisher.sent).toEqual([]);
      expect((await read(id)).targetExecutionState).toBe(PUBLISHING);
    });
  },
);
