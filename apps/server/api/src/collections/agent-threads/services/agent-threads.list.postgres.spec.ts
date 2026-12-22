import { randomUUID } from 'node:crypto';
import type { AgentMessagesService } from '@api/collections/agent-messages/services/agent-messages.service';
import { AgentThreadsService } from '@api/collections/agent-threads/services/agent-threads.service';
import { type Prisma, PrismaClient } from '@genfeedai/prisma';
import { createMockLogger } from '@libs/logger/logger.mock';
import { createMediaUrlExtension } from '@libs/prisma/media-url.extension';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { PrismaPg } from '@prisma/adapter-pg';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.unmock('@genfeedai/prisma');
vi.unmock('@prisma/adapter-pg');

// Explicit opt-in only: an isolated, fully migrated database, never
// DATABASE_URL. Every test uses fresh ids and rows are not cleaned up.
const connectionString = process.env.AGENT_MASTER_THREAD_TEST_DATABASE_URL;

const CDN = 'http://127.0.0.1';
const PAGE = { limit: 50, page: 1, skip: 0 };

/**
 * The thread list reads a projection of each snapshot and one execution and
 * picture per thread. The projection and the per-thread picks are SQL, so they
 * are proved against a real database.
 */
describe.skipIf(!connectionString)(
  'agent thread list reads PostgreSQL end-to-end',
  () => {
    const prisma = connectionString
      ? new PrismaClient({
          adapter: new PrismaPg({ connectionString }),
        }).$extends(createMediaUrlExtension({ cdnUrl: CDN }))
      : null;
    const database = () => {
      if (!prisma) {
        throw new Error('AGENT_MASTER_THREAD_TEST_DATABASE_URL is required');
      }
      return prisma;
    };

    const service = () =>
      new AgentThreadsService(
        asPrismaService(database()),
        createMockLogger(),
        {} as unknown as AgentMessagesService,
      );

    let suffix: string;
    let organizationId: string;
    let otherOrganizationId: string;
    let userId: string;
    let workflowId: string;
    let workflowVersionId: string;

    const id = (label: string) => `${label}-${suffix}`;

    // A database trigger promotes `result.metadata.threadId` to the column.
    const promotedThread = (threadId: string) => ({ metadata: { threadId } });

    async function createOrganization(orgId: string) {
      await database().organization.create({
        data: { id: orgId, label: orgId, slug: orgId, userId },
      });
    }

    async function createThread(label: string) {
      const thread = await database().agentThread.create({
        data: { id: id(label), organizationId, userId },
      });
      return thread.id;
    }

    async function createExecution(
      executionId: string,
      threadId: string,
      createdAt: Date,
      orgId = organizationId,
      status: 'PENDING' | 'RUNNING' | 'COMPLETED' | 'FAILED' = 'RUNNING',
    ) {
      await database().workflowExecution.create({
        data: {
          createdAt,
          id: executionId,
          organizationId: orgId,
          result: promotedThread(threadId),
          status,
          userId,
          workflowId,
          workflowVersionId,
        },
      });
    }

    async function createImage(
      label: string,
      workflowExecutionId: string,
      createdAt = new Date('2026-01-01T00:00:00.000Z'),
    ) {
      await database().ingredient.create({
        data: {
          category: 'IMAGE',
          createdAt,
          id: id(label),
          organizationId,
          s3Key: `ingredients/images/${id(label)}`,
          thumbnailKey: `ingredients/thumbnails/${id(label)}.webp`,
          userId,
          workflowExecutionId,
        },
      });
      return {
        thumbnailUrl: `${CDN}/ingredients/thumbnails/${id(label)}.webp`,
        url: `${CDN}/ingredients/images/${id(label)}`,
      };
    }

    async function createVideo(
      label: string,
      workflowExecutionId: string,
      createdAt: Date,
      duration: number,
    ) {
      const metadata = await database().metadata.create({
        data: { duration, extension: 'MP4', label },
      });
      await database().ingredient.create({
        data: {
          category: 'VIDEO',
          createdAt,
          id: id(label),
          metadataId: metadata.id,
          organizationId,
          s3Key: `ingredients/videos/${id(label)}`,
          userId,
          workflowExecutionId,
        },
      });
      return `${CDN}/ingredients/videos/${id(label)}`;
    }

    async function listThreads() {
      const { docs } = await service().getUserThreads(
        userId,
        organizationId,
        undefined,
        undefined,
        undefined,
        PAGE,
      );
      return new Map(docs.map((thread) => [String(thread.id), thread]));
    }

    beforeEach(async () => {
      suffix = randomUUID().slice(0, 8);
      userId = id('user');
      organizationId = id('org');
      otherOrganizationId = id('other-org');
      workflowId = id('workflow');
      workflowVersionId = id('workflow-version');
      await database().user.create({ data: { handle: userId, id: userId } });
      await createOrganization(organizationId);
      await createOrganization(otherOrganizationId);
      await database().$transaction(async (transaction) => {
        await transaction.workflow.create({
          data: {
            currentVersionId: workflowVersionId,
            id: workflowId,
            organizationId,
            userId,
          },
        });
        await transaction.workflowVersion.create({
          data: {
            contentHash: 'sha256:v1:fixture',
            graph: { edges: [], lockedNodeIds: [], nodes: [] },
            id: workflowVersionId,
            organizationId,
            userId,
            version: 1,
            workflowId,
          },
        });
      });
    });

    afterAll(async () => {
      await prisma?.$disconnect();
    });

    it('reports a thread whose run is older than 500 runs of another thread', async () => {
      const quiet = await createThread('quiet');
      const busy = await createThread('busy');
      await createExecution(id('quiet-run'), quiet, new Date('2026-01-01'));
      const image = await createImage('quiet-image', id('quiet-run'));
      await database().workflowExecution.createMany({
        data: Array.from({ length: 501 }, (_, index) => ({
          createdAt: new Date(Date.UTC(2026, 1, 1, 0, 0, index)),
          id: id(`busy-run-${index}`),
          organizationId,
          result: promotedThread(busy),
          status: 'COMPLETED' as const,
          userId,
          workflowId,
          workflowVersionId,
        })),
      });

      const threads = await listThreads();

      expect(threads.get(quiet)).toMatchObject({
        lastGeneratedAssetUrl: image.url,
        runId: id('quiet-run'),
        runStatus: 'running',
      });
      expect(threads.get(busy)).toMatchObject({ runId: id('busy-run-500') });
    });

    it('lists the thumbnail of the newest generated image', async () => {
      const threadId = await createThread('pictured');
      await createExecution(id('run'), threadId, new Date('2026-01-01'));
      await createImage('older', id('run'), new Date('2026-01-01'));
      const newest = await createImage(
        'newest',
        id('run'),
        new Date('2026-01-02'),
      );

      const threads = await listThreads();

      expect(threads.get(threadId)).toMatchObject({
        lastGeneratedAssetThumbnailUrl: newest.thumbnailUrl,
        lastGeneratedAssetUrl: newest.url,
      });
    });

    it('lists the newest four things a thread made and counts them all', async () => {
      const threadId = await createThread('mixed');
      const other = await createThread('other');
      await createExecution(id('run-a'), threadId, new Date('2026-01-01'));
      await createExecution(id('run-b'), threadId, new Date('2026-01-02'));
      await createExecution(id('run-other'), other, new Date('2026-01-01'));
      const day = (date: number) => new Date(Date.UTC(2026, 1, date));
      const first = await createImage('first', id('run-a'), day(1));
      // More videos than one kind may bring, all newer than the only picture.
      for (let index = 0; index < 11; index += 1) {
        await createVideo(`clip-${index}`, id('run-a'), day(2 + index), 5);
      }
      const unmeasured = await createVideo('raw', id('run-b'), day(20), 0);
      const reel = await createVideo('reel', id('run-b'), day(21), 24.4);
      const only = await createImage('only', id('run-other'), day(1));

      const threads = await listThreads();

      expect(threads.get(threadId)).toMatchObject({
        lastGeneratedAssetThumbnailUrl: first.thumbnailUrl,
        lastGeneratedAssetUrl: first.url,
      });
      expect(threads.get(threadId)?.generatedAssets).toEqual({
        count: 14,
        latest: [
          { durationSeconds: 24.4, kind: 'video', url: reel },
          { kind: 'video', url: unmeasured },
          ...[10, 9].map((index) => ({
            durationSeconds: 5,
            kind: 'video',
            url: `${CDN}/ingredients/videos/${id(`clip-${index}`)}`,
          })),
        ],
      });
      expect(threads.get(other)?.generatedAssets).toEqual({
        count: 1,
        latest: [{ kind: 'image', ...only }],
      });
    });

    it('lists the thumbnail when the last reply names a generated original', async () => {
      const threadId = await createThread('replied');
      await createExecution(id('run'), threadId, new Date('2026-01-01'));
      const first = await createImage('first', id('run'));
      await createImage('second', id('run'), new Date('2026-01-02'));
      await database().agentThreadSnapshot.create({
        data: {
          data: {
            lastAssistantMessage: {
              content: 'Here it is',
              createdAt: '2026-01-03T00:00:00.000Z',
              metadata: { uiActions: [{ images: [first.url] }] },
            },
          },
          organizationId,
          threadId,
        },
      });

      const threads = await listThreads();

      expect(threads.get(threadId)).toMatchObject({
        lastGeneratedAssetThumbnailUrl: first.thumbnailUrl,
        lastGeneratedAssetUrl: first.url,
      });
    });

    it('lists no thumbnail for a picture that is not a generated image', async () => {
      const threadId = await createThread('external');
      await createExecution(id('run'), threadId, new Date('2026-01-01'));
      await createImage('generated', id('run'));
      await database().agentThreadSnapshot.create({
        data: {
          data: {
            lastAssistantMessage: {
              content: 'Here it is',
              createdAt: '2026-01-03T00:00:00.000Z',
              metadata: { mediaUrl: `${CDN}/external.png` },
            },
          },
          organizationId,
          threadId,
        },
      });

      const threads = await listThreads();

      expect(threads.get(threadId)?.lastGeneratedAssetUrl).toBe(
        `${CDN}/external.png`,
      );
      expect(
        threads.get(threadId)?.lastGeneratedAssetThumbnailUrl,
      ).toBeUndefined();
      expect(threads.get(threadId)?.generatedAssets).toBeUndefined();
    });

    it('reports preview, pending question and timeline fallback from the snapshot', async () => {
      const asking = await createThread('asking');
      const narrated = await createThread('narrated');
      await database().agentThreadSnapshot.create({
        data: {
          data: {
            activeRun: { runId: 'run-asking', status: 'running' },
            lastAssistantMessage: {
              content: 'Which colour?',
              createdAt: '2026-01-02T00:00:00.000Z',
            },
            lastSequence: 7,
            pendingInputRequests: [{ requestId: 'request-1' }],
          },
          organizationId,
          threadId: asking,
        },
      });
      await database().agentThreadSnapshot.create({
        data: {
          data: {
            lastAssistantMessage: { content: '   ' },
            timeline: [
              {
                createdAt: '2026-01-01T00:00:00.000Z',
                detail: 'Earlier reply',
                kind: 'assistant',
              },
              {
                createdAt: '2026-01-02T00:00:00.000Z',
                detail: 'Latest reply',
                kind: 'assistant',
              },
              {
                createdAt: '2026-01-03T00:00:00.000Z',
                detail: 'A tool step',
                kind: 'tool',
              },
              { detail: '  ', kind: 'assistant' },
            ],
            updatedAt: '2026-01-04T00:00:00.000Z',
          },
          organizationId,
          threadId: narrated,
        },
      });

      const threads = await listThreads();

      expect(threads.get(asking)).toMatchObject({
        attentionState: 'needs-input',
        decisionHref: expect.stringContaining('inputRequestId=request-1'),
        lastActivityAt: '2026-01-02T00:00:00.000Z',
        lastAssistantPreview: 'Which colour?',
        pendingInputCount: 1,
        statusSequence: 7,
      });
      expect(threads.get(narrated)).toMatchObject({
        lastActivityAt: '2026-01-02T00:00:00.000Z',
        lastAssistantPreview: 'Latest reply',
        statusSequence: 0,
      });
    });

    it('reads nothing another organization stored under the same thread id', async () => {
      const threadId = await createThread('mine');
      await database().agentThreadSnapshot.create({
        data: {
          data: {
            lastAssistantMessage: { content: 'Not yours' },
            lastSequence: 9,
          },
          organizationId: otherOrganizationId,
          threadId,
        },
      });
      await createExecution(
        id('foreign-run'),
        threadId,
        new Date('2026-01-01'),
        otherOrganizationId,
      );
      await createImage('foreign-image', id('foreign-run'));

      const summary = (await listThreads()).get(threadId);

      expect(summary?.lastAssistantPreview).toBeUndefined();
      expect(summary?.lastGeneratedAssetUrl).toBeUndefined();
      expect(summary?.runId).toBeUndefined();
      expect(summary?.statusSequence).toBe(0);
    });

    describe('agent runs', () => {
      const hourAgo = () => new Date(Date.now() - 60 * 60 * 1000);
      const daysAgo = () => new Date(Date.now() - 3 * 24 * 60 * 60 * 1000);

      async function createRunThread(
        label: string,
        run: {
          execution?: 'PENDING' | 'RUNNING' | 'COMPLETED' | 'FAILED';
          executionAt?: Date;
          snapshot?: Record<string, unknown>;
        },
      ) {
        const threadId = await createThread(label);
        if (run.execution) {
          await createExecution(
            id(`${label}-run`),
            threadId,
            run.executionAt ?? hourAgo(),
            organizationId,
            run.execution,
          );
        }
        if (run.snapshot) {
          await database().agentThreadSnapshot.create({
            data: {
              data: run.snapshot as Prisma.InputJsonValue,
              organizationId,
              threadId,
            },
          });
        }
        return threadId;
      }

      const activeRun = (
        label: string,
        status: string,
        completedAt?: Date,
      ) => ({
        completedAt: completedAt?.toISOString(),
        runId: id(`${label}-run`),
        status,
      });

      it('never loads an idle thread to find the running one', async () => {
        const idleIds = Array.from({ length: 200 }, (_, index) =>
          id(`idle-${index}`),
        );
        await database().agentThread.createMany({
          data: idleIds.map((threadId) => ({
            id: threadId,
            organizationId,
            userId,
          })),
        });
        const running = await createRunThread('running', {
          execution: 'RUNNING',
        });
        const idle = new Set(idleIds);
        const guarded = database().$extends({
          query: {
            agentThread: {
              async findMany({ args, query }) {
                const rows = await query(args);
                if (rows.some((row) => idle.has(String(row.id)))) {
                  throw new Error('loaded an idle thread');
                }
                return rows;
              },
            },
          },
        });

        const runs = await new AgentThreadsService(
          asPrismaService(guarded),
          createMockLogger(),
          {} as unknown as AgentMessagesService,
        ).listAgentRuns(userId, organizationId, undefined, 50);

        expect(runs.map((run) => run.threadId)).toEqual([running]);
      });

      it('lists every waiting, running and recently failed run', async () => {
        const expected = new Map<string, string>();
        const expectRun = (threadId: string, state: string) =>
          expected.set(threadId, state);

        expectRun(
          await createRunThread('queued', { execution: 'PENDING' }),
          'running',
        );
        expectRun(
          await createRunThread('local', {
            snapshot: { activeRun: activeRun('local', 'running') },
          }),
          'running',
        );
        expectRun(
          await createRunThread('asking', {
            snapshot: {
              pendingInputRequests: [{ requestId: 'request-1' }],
            },
          }),
          'awaiting_input',
        );
        expectRun(
          await createRunThread('approving', {
            snapshot: { pendingApprovals: [{ requestId: 'approval-1' }] },
          }),
          'awaiting_confirmation',
        );
        expectRun(
          await createRunThread('planning', {
            snapshot: { latestProposedPlan: { awaitingApproval: true } },
          }),
          'awaiting_confirmation',
        );
        expectRun(
          await createRunThread('failed', { execution: 'FAILED' }),
          'failed',
        );
        // Started days ago and failed an hour ago: the snapshot says when.
        expectRun(
          await createRunThread('long-run', {
            execution: 'FAILED',
            executionAt: daysAgo(),
            snapshot: {
              activeRun: activeRun('long-run', 'failed', hourAgo()),
            },
          }),
          'failed',
        );

        await createRunThread('old-failure', {
          execution: 'FAILED',
          executionAt: daysAgo(),
        });
        await createRunThread('done', {
          execution: 'COMPLETED',
          snapshot: { activeRun: activeRun('done', 'completed') },
        });
        // A finished execution wins over a snapshot that still says running.
        await createRunThread('stale', {
          execution: 'COMPLETED',
          snapshot: { activeRun: activeRun('stale', 'running') },
        });
        const archived = await createRunThread('archived', {
          execution: 'RUNNING',
        });
        await database().agentThread.update({
          data: { status: 'archived' },
          where: { id: archived },
        });
        const foreign = await createThread('foreign');
        await createExecution(
          id('foreign-only-run'),
          foreign,
          hourAgo(),
          otherOrganizationId,
        );

        const runs = await service().listAgentRuns(
          userId,
          organizationId,
          undefined,
          50,
        );

        expect(
          new Map(runs.map((run) => [run.threadId, run.runtimeState])),
        ).toEqual(expected);
      });
    });
  },
);
