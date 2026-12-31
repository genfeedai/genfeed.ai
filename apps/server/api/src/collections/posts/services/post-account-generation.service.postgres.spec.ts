import { randomUUID } from 'node:crypto';
import {
  acceptanceDatabaseUrl,
  silentLogger,
} from '@api/collections/outliers/services/breakout-acceptance.world.fixture';
import type { GenerateAccountPostDto } from '@api/collections/posts/dto/generate-account-post.dto';
import { openPostGenerationWorld } from '@api/collections/posts/services/fixtures/post-generation.world.fixture';
import { PostAccountGenerationService } from '@api/collections/posts/services/post-account-generation.service';
import type { AccountGenerationJobData } from '@api/collections/posts/services/post-account-generation-job.types';
import { PostAccountGenerationRunnerService } from '@api/collections/posts/services/post-account-generation-runner.service';
import type { BrandedTextGenerationRequestV1 } from '@api/services/branded-text-generation/branded-text-generation.types';
import { testTextTaskModel } from '@api/services/text-task-model/text-task-model.fixture';
import {
  CredentialPlatform,
  PublishApprovalStatus,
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
vi.mock('@api/collections/templates/services/templates.service', () => ({
  TemplatesService: class {},
}));

const connectionString = acceptanceDatabaseUrl();

/**
 * An account run answers with placeholder posts and fills them in later, so the
 * stored rows are what the user gets. The real posts service and activity
 * recorder write them here. The model, the credits, the queue and the live
 * connection are stand-ins; the model stand-in saves and stops as the branded
 * seam does.
 */
describe.skipIf(!connectionString)(
  'account generation against PostgreSQL',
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

    let hasReleasedRun: boolean;
    let answers: Array<string | Error>;
    /** Runs after the model answered and before the text is saved. */
    let beforeSave: () => Promise<unknown>;
    let liveUpdates: Array<{ path: string; status: string }>;
    let job: AccountGenerationJobData;
    let service: PostAccountGenerationService;
    let runner: PostAccountGenerationRunnerService;

    async function writeText(request: BrandedTextGenerationRequestV1) {
      await request.admitDispatch?.();
      const text = answers.shift() ?? 'Generated';
      if (text instanceof Error) throw text;
      const receipt = {
        compliance: 'unverified',
        execution: { providerAttemptRef: `openrouter:${randomUUID()}` },
        id: randomUUID(),
        revision: 4,
        state: 'needs_review',
      };
      expect(request.acceptText(text)).toBe(true);
      await beforeSave();
      try {
        const { postId } = await request.persistText(text);
        return {
          hasNewDispatch: true,
          kind: 'completed',
          postId,
          receipt,
          text,
        };
      } catch {
        return {
          hasNewDispatch: true,
          kind: 'stopped',
          postId: null,
          reasonCode: 'artifact_persist_failed',
          receipt: { ...receipt, state: 'failed' },
        };
      }
    }

    async function start(format: 'post' | 'thread', count: number) {
      const dto: GenerateAccountPostDto = {
        count,
        credentialId,
        format,
        topic: 'AI technology',
      };
      const created = await service.start(dto, identity as never);
      return created.map((post) => post.id);
    }
    async function generate(format: 'post' | 'thread', count: number) {
      const ids = await start(format, count);
      await runner.process(job);
      return ids;
    }
    async function retry(id: string) {
      hasReleasedRun = false;
      await service.retry(id, randomUUID(), identity as never);
      // The retry runs on after the answer; giving its hold back ends it.
      // A thread can take over a second on a busy machine, the default limit.
      await vi.waitFor(() => expect(hasReleasedRun).toBe(true), {
        timeout: 10_000,
      });
    }
    const stored = (ids: string[]) =>
      db.post.findMany({
        orderBy: { order: 'asc' },
        select: {
          brandedReceiptState: true,
          description: true,
          targetError: true,
          targetExecutionState: true,
        },
        where: { id: { in: ids }, organizationId },
      });
    const approve = (postId: string) =>
      world.approvals.createForCurrentPost({
        actorUserId: userId,
        mode: 'immediate',
        organizationId,
        postId,
        provenance: { surface: 'test' },
      });
    const savedDraft = (description: string) => ({
      brandedReceiptState: 'needs_review',
      description,
      targetError: null,
      targetExecutionState: TargetExecutionState.DRAFT,
    });

    beforeAll(world.seed);
    afterAll(world.close);

    beforeEach(() => {
      answers = [];
      beforeSave = async () => undefined;
      liveUpdates = [];
      const accounts = {
        resolve: async () => ({
          account: {
            handle: 'acct',
            id: credentialId,
            label: 'Acct',
            platform: CredentialPlatform.TWITTER,
          },
          brand: { id: brandId, label: 'Brand' },
          constraints: {
            maxWeightedCharacters: 280,
            notes: [],
            supportsThreads: true,
            usesWeightedCharacters: true,
          },
          promptHints: [],
        }),
      };
      const billing = {
        assertBatchSize: () => undefined,
        bindDispatch: async () => null,
        queuedApiKey: async () => undefined,
        releaseRun: async () => {
          hasReleasedRun = true;
        },
        reserveRun: async () => ({
          apiKey: undefined,
          creditsPerDispatch: 0,
          poolReservationId: null,
        }),
      };
      const learning = {
        bindArtifact: async () => undefined,
        resolve: async (_dto: unknown, created: unknown[]) => ({
          contributions: created.map(() => ({})),
          receipts: created.map(() => ({ mode: 'unavailable' })),
        }),
        revalidate: async () => undefined,
      };
      const queue = {
        claim: async () => undefined,
        enqueue: async (data: AccountGenerationJobData) => {
          job = data;
        },
        release: async () => undefined,
        renew: async () => undefined,
      };
      const live = {
        emit: async (path: string, { status }: { status: string }) => {
          liveUpdates.push({ path, status });
        },
      };
      const model = testTextTaskModel();
      model.resolve.mockResolvedValue('openai/gpt-5-mini');
      service = new PostAccountGenerationService(
        accounts as never,
        recorder,
        model,
        billing as never,
        { resolve: async () => ({ mode: 'approved_brand' }) } as never,
        { generate: writeText, generateThread: writeText } as never,
        learning as never,
        silentLogger,
        posts,
        {} as never,
        live as never,
        queue as never,
      );
      runner = new PostAccountGenerationRunnerService(
        service,
        queue as never,
        billing as never,
        accounts as never,
        posts,
        silentLogger,
        live as never,
      );
    });

    const nothing = { approvals: 0, jobs: 0 };

    it.each([
      { count: 2, format: 'post' as const },
      { count: 3, format: 'thread' as const },
    ])(
      'never asks to publish the placeholders of a $format run',
      async ({ count, format }) => {
        const ids = await start(format, count);

        expect(await world.publishRequestsFor(ids)).toEqual(nothing);

        await runner.process(job);

        expect(await world.publishRequestsFor(ids)).toEqual(nothing);
      },
    );

    it('never asks to publish the placeholders of a later page', async () => {
      const firstPage = await generate('post', 11);

      expect(job.offset).toBe(10);
      expect(firstPage).not.toContain(job.postIds[0]);
      expect(await world.publishRequestsFor(job.postIds)).toEqual(nothing);

      answers = ['Eleventh post'];
      await runner.process(job);

      expect(await stored(job.postIds)).toEqual([savedDraft('Eleventh post')]);
      expect(await world.publishRequestsFor(job.postIds)).toEqual(nothing);
    });

    it('stores each generated post as a draft', async () => {
      answers = ['First post', 'Second post'];

      const ids = await generate('post', 2);

      expect(await stored(ids)).toEqual([
        savedDraft('First post'),
        savedDraft('Second post'),
      ]);
      expect(
        liveUpdates.filter(({ status }) => status === Status.COMPLETED),
      ).toHaveLength(2);
    });

    it('stores a generated thread as drafts in order', async () => {
      answers = ['One\n\nTwo\n\nThree'];

      const ids = await generate('thread', 3);

      expect(await stored(ids)).toEqual([
        savedDraft('One'),
        savedDraft('Two'),
        savedDraft('Three'),
      ]);
    });

    it.each([
      { count: 1, format: 'post' as const, text: 'Better', texts: ['Better'] },
      {
        count: 3,
        format: 'thread' as const,
        text: 'One\n\nTwo\n\nThree',
        texts: ['One', 'Two', 'Three'],
      },
    ])(
      'stores the retry of a failed $format',
      async ({ count, format, text, texts }) => {
        answers = [new Error('provider unavailable'), text];
        const ids = await generate(format, count);
        expect(
          (await stored(ids)).map((post) => post.targetExecutionState),
        ).toEqual(texts.map(() => TargetExecutionState.FAILED));

        await retry(ids[0]);

        expect(await stored(ids)).toEqual(texts.map(savedDraft));
        expect(await world.publishRequestsFor(ids)).toEqual(nothing);
      },
    );

    it('leaves a post alone that is being sent when the text arrives', async () => {
      answers = ['Late text'];
      const [id] = await start('post', 1);
      beforeSave = async () => {
        await db.post.update({
          data: { description: 'Text the customer approved' },
          where: { id },
        });
        await approve(id);
      };

      await runner.process(job);

      expect(await stored([id])).toEqual([
        {
          brandedReceiptState: null,
          description: 'Text the customer approved',
          targetError: null,
          targetExecutionState: TargetExecutionState.PUBLISHING,
        },
      ]);
      expect(liveUpdates.filter(({ path }) => path.includes(id))).toEqual([]);
    });

    it('finishes a placeholder an earlier version asked to publish', async () => {
      answers = ['First post'];
      const [id] = await start('post', 1);
      const approval = await approve(id);

      await runner.process(job);

      expect(await stored([id])).toEqual([savedDraft('First post')]);
      expect(
        await db.post.findFirst({
          select: { publishApprovalId: true, reviewVersionPinId: true },
          where: { id, organizationId },
        }),
      ).toEqual({ publishApprovalId: null, reviewVersionPinId: null });
      expect(
        await db.publishApproval.findFirst({
          select: { status: true },
          where: { id: approval.id, organizationId },
        }),
      ).toEqual({ status: PublishApprovalStatus.INVALIDATED });
    });
  },
);
