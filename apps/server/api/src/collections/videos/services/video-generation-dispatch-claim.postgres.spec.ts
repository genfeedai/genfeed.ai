import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { ImageGenerationDispatchClaimService } from '@api/collections/images/services/image-generation-dispatch-claim.service';
import { VideoGenerationService } from '@api/collections/videos/services/video-generation.service';
import { VideoGenerationDispatchClaimService } from '@api/collections/videos/services/video-generation-dispatch-claim.service';
import { VideoGenerationExecutionService } from '@api/collections/videos/services/video-generation-execution.service';
import { billableProfile } from '@api/helpers/utils/credits/model-billable-quote.fixture';
import { VideoGenerationPollSchedulerService } from '@api/queues/video-provider-poll/video-generation-poll-scheduler.service';
import { generationKindsWithOff } from '@api/shared/services/generation-kind-access/generation-kind-access.testing';
import { IngredientStatus } from '@genfeedai/contracts';
import { quoteModelBillablePricing } from '@genfeedai/pricing';
import { PrismaClient } from '@genfeedai/prisma';
import { PrismaPg } from '@prisma/adapter-pg';
import { Pool } from 'pg';

vi.unmock('@genfeedai/prisma');
vi.unmock('@prisma/adapter-pg');

describe('durable video dispatch ownership', () => {
  const schema = `video_dispatch_${randomUUID().replaceAll('-', '')}`;
  let pool: Pool;
  let prisma: PrismaClient;
  let claims: VideoGenerationDispatchClaimService;
  let imageClaims: ImageGenerationDispatchClaimService;
  const context = (
    ingredientId: string,
    sourceActionId: string,
    organizationId = 'org-1',
  ) => ({
    user: { organizationId },
    createVideoDto: { sourceActionId },
    ingredientData: { id: ingredientId },
  });

  beforeAll(async () => {
    const connectionString = process.env.WORKFLOW_BILLING_TEST_DATABASE_URL;
    if (!connectionString)
      throw new Error(
        'Dedicated local video dispatch PostgreSQL fixture required',
      );
    const url = new URL(connectionString);
    if (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))
      throw new Error('Only loopback PostgreSQL fixtures allowed');
    pool = new Pool({ connectionString, options: '-c timezone=UTC' });
    const migration = [
      '20261210190000_video_generation_dispatch_claim',
      '20261211060000_video_dispatch_submission_marker',
      '20261211080000_media_dispatch_category',
    ]
      .map((name) =>
        readFileSync(
          new URL(
            `../../../../../../../packages/prisma/prisma/migrations/${name}/migration.sql`,
            import.meta.url,
          ),
          'utf8',
        ),
      )
      .join('\n');
    await pool.query(
      `CREATE SCHEMA "${schema}"; SET search_path TO "${schema}"; ${migration}`,
    );
    await pool.query(
      `CREATE TYPE "${schema}"."IngredientStatus" AS ENUM (${Object.values(
        IngredientStatus,
      )
        .map((value) => `'${value}'`)
        .join(
          ',',
        )}); CREATE TYPE "${schema}"."IngredientCategory" AS ENUM ('VIDEO', 'IMAGE'); CREATE TABLE "${schema}"."ingredients" ("id" TEXT PRIMARY KEY, "organizationId" TEXT NOT NULL, "category" "${schema}"."IngredientCategory" DEFAULT 'VIDEO', "status" "${schema}"."IngredientStatus" DEFAULT 'PROCESSING', "generationBilling" JSONB, "sourceActionId" TEXT, "isDeleted" BOOLEAN DEFAULT false)`,
    );
    await pool.query(
      `CREATE TABLE "${schema}"."credit_reservations" ("id" TEXT PRIMARY KEY, "organizationId" TEXT, "workloadId" TEXT, "workloadType" TEXT DEFAULT 'media-generation', "metadata" JSONB, "isDeleted" BOOLEAN DEFAULT false)`,
    );
    url.searchParams.set('options', `-c timezone=UTC -c search_path=${schema}`);
    prisma = new PrismaClient({
      adapter: new PrismaPg({ connectionString: url.toString() }, { schema }),
    });
    claims = new VideoGenerationDispatchClaimService(prisma);
    imageClaims = new ImageGenerationDispatchClaimService(prisma);
  });
  afterAll(async () => {
    await prisma?.$disconnect();
    await pool?.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    await pool?.end();
  });

  async function output(
    id: string,
    status = IngredientStatus.PROCESSING,
    confirmed = false,
    organizationId = 'org-1',
  ) {
    await pool.query(
      `INSERT INTO "${schema}"."ingredients" ("id", "organizationId", "status") VALUES ($1, $2, $3)`,
      [id, organizationId, status],
    );
    if (confirmed) await failure(id, organizationId);
  }

  async function failure(id: string, organizationId = 'org-1') {
    await pool.query(
      `INSERT INTO "${schema}"."credit_reservations" ("id", "organizationId", "workloadId", "metadata") VALUES ($1, $2, $3, $4)`,
      [
        id,
        organizationId,
        id,
        {
          assetId: id,
          submissionIntent: { version: 1, provider: 'replicate' },
          confirmedFailure: {
            version: 1,
            ingredientId: id,
            provider: 'replicate',
            kind: 'provider-terminal',
            observedAt: new Date().toISOString(),
          },
        },
      ],
    );
  }

  it('does not use a failed early slot as permission to replay a batch still being dispatched', async () => {
    const owner = {
      ...context('early-root', 'early'),
      createVideoDto: { sourceActionId: 'early', outputs: 2 },
    };
    await output('early-root', IngredientStatus.FAILED, true);
    expect(await claims.claim(owner)).toBe(true);
    expect(await claims.findReplay('org-1', 'early')).toEqual({
      ingredientIds: ['early-root'],
    });
    expect(await claims.claim(context('early-duplicate', 'early'))).toBe(false);
    await output('early-child');
    await claims.bindOutputs(owner, ['early-child']);
    expect(await claims.findReplay('org-1', 'early')).toEqual({
      ingredientIds: ['early-root', 'early-child'],
    });
  });

  it('requires durable negative proof for legacy failed outputs', async () => {
    await output('legacy-failed', IngredientStatus.FAILED);
    await pool.query(
      `UPDATE "${schema}"."ingredients" SET "sourceActionId" = 'legacy' WHERE "id" = 'legacy-failed'`,
    );
    expect(await claims.findReplay('org-1', 'legacy')).toEqual({
      ingredientIds: ['legacy-failed'],
    });
    await failure('legacy-failed');
    expect(await claims.findReplay('org-1', 'legacy')).toBeNull();
  });

  it('does not accept another tenant’s negative proof', async () => {
    await output('foreign-proof', IngredientStatus.FAILED);
    await claims.claim(context('foreign-proof', 'proof-scope'));
    await failure('foreign-proof', 'foreign-org');
    expect(await claims.findReplay('org-1', 'proof-scope')).toEqual({
      ingredientIds: ['foreign-proof'],
    });
  });

  it('does not create a second billable job when the public service retries a lost response after restart', async () => {
    const user = { id: 'actor', userId: 'actor', organizationId: 'org-1' };
    const quote = quoteModelBillablePricing(
      billableProfile(),
      {
        modelKey: 'test/model',
        provider: 'replicate',
        outputs: 1,
        requests: 1,
      },
      1,
      '2026-09-30T00:00:00.000Z',
    );
    if (quote.status !== 'priced') throw new Error(quote.reason);
    const request = {
      user,
      creditsConfig: {
        modelQuote: quote.snapshot,
        amount: quote.snapshot.credits,
        reservationId: 'lost-response-hold',
        settlement: 'completion',
      },
    };
    const dto = {
      sourceActionId: 'transport-loss',
      waitForCompletion: false,
      outputs: 1,
    };
    const jobs: string[] = [];
    const heldOutputs = new Set<string>();
    const videos = {
      findOne: (
        where: import('@genfeedai/prisma').Prisma.IngredientWhereInput,
      ) =>
        prisma.ingredient.findFirst({
          where,
          select: { id: true, status: true, isDeleted: true },
        }),
      patchAll: vi.fn().mockResolvedValue({ modifiedCount: 1 }),
    };
    function application(durableClaims: VideoGenerationDispatchClaimService) {
      const execution = new VideoGenerationExecutionService(
        { record: async () => ({ id: 'activity' }) } as never,
        { notifyFailedGeneration: async () => undefined } as never,
        {
          hasPool: () => false,
          releasePool: async () => {
            heldOutputs.clear();
          },
          bindOutput: async (
            _request: unknown,
            output: { ingredientId: string },
          ) => {
            heldOutputs.add(output.ingredientId);
          },
          releaseOutput: async (id: string) => {
            heldOutputs.delete(id);
          },
        } as never,
        { debug: () => undefined, error: () => undefined } as never,
        { patch: async () => undefined } as never,
        {
          providerFor: () => 'fliq',
          prepareFalDispatch: () => undefined,
          dispatch: async (params: {
            idempotencyKey: string;
            onProviderSubmissionStarted: () => Promise<void>;
          }) => {
            await params.onProviderSubmissionStarted();
            jobs.push(params.idempotencyKey);
            throw new Error('injected loss of accepted POST response');
          },
        } as never,
        new VideoGenerationPollSchedulerService(
          {} as never,
          {} as never,
          {} as never,
          { schedule: vi.fn() } as never,
          { debug: () => undefined, error: () => undefined } as never,
        ),
        {} as never,
        videos as never,
        { publishBackgroundTaskUpdate: async () => undefined } as never,
        {} as never,
        { open: async () => undefined } as never,
        durableClaims,
      );
      return new VideoGenerationService(
        generationKindsWithOff(),
        {} as never,
        { ensureDeferredCredits: async () => undefined } as never,
        execution,
        {
          resolve: async () => ({ model: 'fliq/test', user }),
          prepare: async () => {
            const id = `transport-output-${randomUUID()}`;
            await output(id);
            return {
              user,
              createVideoDto: dto,
              request,
              model: 'fliq/test',
              brand: { id: 'brand' },
              ingredientData: { id },
              metadataData: { id: 'metadata' },
              pendingIngredientIds: [id],
              promptData: { id: 'prompt', original: 'a video' },
              promptInput: { prompt: 'a video' },
              promptParams: { prompt: 'a video' },
              referenceIds: [],
              referenceImageUrls: [],
              height: 1080,
              width: 1920,
            };
          },
        } as never,
        videos as never,
        {} as never,
        durableClaims,
      );
    }
    await expect(
      application(claims).generateVideo(user as never, dto, request as never),
    ).rejects.toThrow('injected loss');
    expect(jobs).toHaveLength(1);
    const first = await prisma.mediaGenerationDispatch.findUniqueOrThrow({
      where: {
        organizationId_category_sourceActionId: {
          organizationId: 'org-1',
          category: 'VIDEO',
          sourceActionId: dto.sourceActionId,
        },
      },
    });
    expect(heldOutputs.has(first.ingredientId)).toBe(true);
    await pool.query(
      `UPDATE "${schema}"."ingredients" SET "status" = 'FAILED' WHERE "id" = $1`,
      [first.ingredientId],
    );
    const restarted = application(
      new VideoGenerationDispatchClaimService(prisma),
    );
    await expect(
      restarted.generateVideo(user as never, dto, request as never),
    ).rejects.toMatchObject({
      response: { code: 'VIDEO_SUBMISSION_UNRESOLVED' },
    });
    await pool.query(`DELETE FROM "${schema}"."ingredients" WHERE "id" = $1`, [
      first.ingredientId,
    ]);
    await expect(
      restarted.generateVideo(user as never, dto, request as never),
    ).rejects.toMatchObject({
      response: { code: 'VIDEO_SUBMISSION_UNRESOLVED' },
    });
    expect(jobs).toEqual([`video-generation-${first.ingredientId}`]);
    expect(heldOutputs.has(first.ingredientId)).toBe(true);
  });

  it('retains every legacy output across live and deleted pages', async () => {
    const ids = Array.from(
      { length: 105 },
      (_, index) => `paged-${String(index).padStart(3, '0')}`,
    );
    await pool.query(
      `INSERT INTO "${schema}"."ingredients" ("id", "organizationId", "sourceActionId", "isDeleted") SELECT value, 'org-1', 'paged-source', value = 'paged-104' FROM unnest($1::text[]) AS value`,
      [ids],
    );
    const replay = await claims.findReplay('org-1', 'paged-source');
    expect(replay?.ingredientIds.slice().sort()).toEqual(ids);
  });

  it('lets only one concurrent request own a billable source action', async () => {
    const contenders = [
      context('concurrent-a', 'concurrent'),
      context('concurrent-b', 'concurrent'),
    ];
    const results = await Promise.all(
      contenders.map((value) => claims.claim(value)),
    );
    expect(results.filter(Boolean)).toHaveLength(1);
    const rows = await prisma.mediaGenerationDispatch.findMany({
      where: { organizationId: 'org-1', sourceActionId: 'concurrent' },
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]?.ingredientId).toBe(
      contenders[results.indexOf(true)]?.ingredientData.id,
    );
  });

  it('keeps an uncertain job claimed after restart, failure status, and output deletion', async () => {
    await output('lost-response');
    const owner = context('lost-response', 'lost');
    expect(await claims.claim(owner)).toBe(true);
    await claims.bindOutputs(owner, ['lost-response']);
    const restarted = new VideoGenerationDispatchClaimService(prisma);
    await pool.query(
      `UPDATE "${schema}"."ingredients" SET "status" = 'FAILED' WHERE "id" = 'lost-response'`,
    );
    expect(await restarted.findReplay('org-1', 'lost')).toEqual({
      ingredientIds: ['lost-response'],
    });
    expect(await restarted.claim(context('duplicate', 'lost'))).toBe(false);
    await pool.query(
      `DELETE FROM "${schema}"."ingredients" WHERE "id" = 'lost-response'`,
    );
    expect(await restarted.findReplay('org-1', 'lost')).toEqual({
      ingredientIds: ['lost-response'],
    });
    expect(
      await restarted.claim(context('duplicate-after-delete', 'lost')),
    ).toBe(false);
  });

  it('releases a claim that crashed before binding any output once its placeholder timed out', async () => {
    const owner = context('crashed-before-post', 'crashed');
    await output('crashed-before-post');
    expect(await claims.claim(owner)).toBe(true);
    // Fresh claim: the first output may still be dispatching.
    expect(await claims.findReplay('org-1', 'crashed')).toEqual({
      ingredientIds: ['crashed-before-post'],
    });
    await pool.query(
      `UPDATE "${schema}"."video_generation_dispatches" SET "createdAt" = NOW() - INTERVAL '31 minutes' WHERE "sourceActionId" = 'crashed'`,
    );
    // Old claim, placeholder still processing: the timeout cron has not run.
    expect(await claims.findReplay('org-1', 'crashed')).toEqual({
      ingredientIds: ['crashed-before-post'],
    });
    // The cron marks the placeholder FAILED without any provider proof.
    await pool.query(
      `UPDATE "${schema}"."ingredients" SET "status" = 'FAILED' WHERE "id" = 'crashed-before-post'`,
    );
    expect(await claims.findReplay('org-1', 'crashed')).toBeNull();
    expect(await claims.claim(context('crashed-retry', 'crashed'))).toBe(true);
  });

  it('releases a bound claim that crashed before its provider POST once its placeholder timed out', async () => {
    const owner = context('bound-crash', 'bound-crash');
    await output('bound-crash');
    expect(await claims.claim(owner)).toBe(true);
    await claims.bindOutputs(owner, ['bound-crash']);
    await pool.query(
      `UPDATE "${schema}"."video_generation_dispatches" SET "createdAt" = NOW() - INTERVAL '31 minutes' WHERE "sourceActionId" = 'bound-crash'`,
    );
    // The timeout cron has not failed the placeholder yet.
    expect(await claims.findReplay('org-1', 'bound-crash')).toEqual({
      ingredientIds: ['bound-crash'],
    });
    await pool.query(
      `UPDATE "${schema}"."ingredients" SET "status" = 'FAILED' WHERE "id" = 'bound-crash'`,
    );
    expect(await claims.findReplay('org-1', 'bound-crash')).toBeNull();
    expect(
      await claims.claim(context('bound-crash-retry', 'bound-crash')),
    ).toBe(true);
  });

  it('does not release a claim whose provider POST began after the replay snapshot', async () => {
    const owner = context('started-race', 'started-race');
    await output('started-race', IngredientStatus.FAILED);
    expect(await claims.claim(owner)).toBe(true);
    await claims.bindOutputs(owner, ['started-race']);
    await pool.query(
      `UPDATE "${schema}"."video_generation_dispatches" SET "createdAt" = NOW() - INTERVAL '31 minutes' WHERE "sourceActionId" = 'started-race'`,
    );
    const stale = await prisma.mediaGenerationDispatch.findUniqueOrThrow({
      where: {
        organizationId_category_sourceActionId: {
          organizationId: 'org-1',
          category: 'VIDEO',
          sourceActionId: 'started-race',
        },
      },
    });
    await claims.markSubmissionStarted(owner);
    const snapshotRead = vi
      .spyOn(prisma.mediaGenerationDispatch, 'findUnique')
      .mockResolvedValueOnce(stale);
    try {
      expect(await claims.findReplay('org-1', 'started-race')).not.toBeNull();
      expect(
        await claims.claim(context('started-duplicate', 'started-race')),
      ).toBe(false);
    } finally {
      snapshotRead.mockRestore();
    }
  });

  it('refuses to mark a submission started for a claim it no longer owns', async () => {
    const owner = context('mark-owner', 'mark-owned');
    await output('mark-owner');
    expect(await claims.claim(owner)).toBe(true);
    await expect(
      claims.markSubmissionStarted(context('mark-intruder', 'mark-owned')),
    ).rejects.toMatchObject({
      response: { code: 'VIDEO_SUBMISSION_UNRESOLVED' },
    });
    await expect(
      claims.markSubmissionStarted(
        context('mark-owner', 'mark-owned', 'org-2'),
      ),
    ).rejects.toMatchObject({
      response: { code: 'VIDEO_SUBMISSION_UNRESOLVED' },
    });
    await claims.releaseFailed(owner);
    await expect(claims.markSubmissionStarted(owner)).rejects.toMatchObject({
      response: { code: 'VIDEO_SUBMISSION_UNRESOLVED' },
    });
    await expect(
      claims.markSubmissionStarted({
        user: { organizationId: 'org-1' },
        createVideoDto: {},
        ingredientData: { id: 'no-source-action' },
      }),
    ).resolves.toBeUndefined();
  });

  it('keeps a bound claim written before the submission marker existed', async () => {
    const owner = context('legacy-bound', 'legacy-bound');
    await output('legacy-bound');
    expect(await claims.claim(owner)).toBe(true);
    await claims.bindOutputs(owner, ['legacy-bound']);
    await pool.query(
      `UPDATE "${schema}"."video_generation_dispatches" SET "submission" = 'untracked', "createdAt" = NOW() - INTERVAL '31 minutes' WHERE "sourceActionId" = 'legacy-bound'`,
    );
    await pool.query(
      `UPDATE "${schema}"."ingredients" SET "status" = 'FAILED' WHERE "id" = 'legacy-bound'`,
    );
    expect(await claims.findReplay('org-1', 'legacy-bound')).toEqual({
      ingredientIds: ['legacy-bound'],
    });
    expect(
      await claims.claim(context('legacy-duplicate', 'legacy-bound')),
    ).toBe(false);
  });

  it('keeps a timed-out claim once an output was bound for a provider POST', async () => {
    const owner = context('bound-timeout', 'bound-timeout');
    await output('bound-timeout');
    expect(await claims.claim(owner)).toBe(true);
    await claims.bindOutputs(owner, ['bound-timeout']);
    await claims.markSubmissionStarted(owner);
    await pool.query(
      `UPDATE "${schema}"."video_generation_dispatches" SET "createdAt" = NOW() - INTERVAL '31 minutes' WHERE "sourceActionId" = 'bound-timeout'`,
    );
    await pool.query(
      `UPDATE "${schema}"."ingredients" SET "status" = 'FAILED' WHERE "id" = 'bound-timeout'`,
    );
    expect(await claims.findReplay('org-1', 'bound-timeout')).toEqual({
      ingredientIds: ['bound-timeout'],
    });
    expect(
      await claims.claim(context('bound-duplicate', 'bound-timeout')),
    ).toBe(false);
  });

  it('does not release a stale unbound snapshot after its owner binds an output', async () => {
    const owner = context('race-root', 'bind-race');
    await output('race-root', IngredientStatus.FAILED);
    expect(await claims.claim(owner)).toBe(true);
    await pool.query(
      `UPDATE "${schema}"."video_generation_dispatches" SET "createdAt" = NOW() - INTERVAL '31 minutes' WHERE "sourceActionId" = 'bind-race'`,
    );
    const stale = await prisma.mediaGenerationDispatch.findUniqueOrThrow({
      where: {
        organizationId_category_sourceActionId: {
          organizationId: 'org-1',
          category: 'VIDEO',
          sourceActionId: 'bind-race',
        },
      },
    });
    await claims.bindOutputs(owner, ['race-root']);
    const snapshotRead = vi
      .spyOn(prisma.mediaGenerationDispatch, 'findUnique')
      .mockResolvedValueOnce(stale);
    try {
      expect(await claims.findReplay('org-1', 'bind-race')).not.toBeNull();
      expect(await claims.claim(context('race-duplicate', 'bind-race'))).toBe(
        false,
      );
    } finally {
      snapshotRead.mockRestore();
    }
  });

  it.each(['soft', 'hard'])(
    'recovers an expired never-bound claim after %s deletion',
    async (deletion) => {
      const sourceActionId = `deleted-unbound-${deletion}`;
      const owner = context(sourceActionId, sourceActionId);
      await output(sourceActionId);
      expect(await claims.claim(owner)).toBe(true);
      await pool.query(
        `UPDATE "${schema}"."video_generation_dispatches" SET "createdAt" = NOW() - INTERVAL '31 minutes' WHERE "sourceActionId" = $1`,
        [sourceActionId],
      );
      await pool.query(
        deletion === 'soft'
          ? `UPDATE "${schema}"."ingredients" SET "isDeleted" = true WHERE "id" = $1`
          : `DELETE FROM "${schema}"."ingredients" WHERE "id" = $1`,
        [sourceActionId],
      );
      expect(await claims.findReplay('org-1', sourceActionId)).toBeNull();
      expect(
        await claims.claim(context(`${sourceActionId}-retry`, sourceActionId)),
      ).toBe(true);
    },
  );

  it('starts a new grace period when retrying a failed old claim', async () => {
    const owner = context('old-grace', 'new-grace');
    expect(await claims.claim(owner)).toBe(true);
    await pool.query(
      `UPDATE "${schema}"."video_generation_dispatches" SET "createdAt" = NOW() - INTERVAL '31 minutes' WHERE "sourceActionId" = 'new-grace'`,
    );
    await claims.releaseFailed(owner);
    const next = context('fresh-grace', 'new-grace');
    await output('fresh-grace', IngredientStatus.FAILED);
    expect(await claims.claim(next)).toBe(true);
    expect(await claims.findReplay('org-1', 'new-grace')).toEqual({
      ingredientIds: ['fresh-grace'],
    });
  });

  it('does not treat a quote-group timeout marker as provider failure proof', async () => {
    const owner = context('group-timeout', 'group-timeout');
    await output('group-timeout', IngredientStatus.FAILED);
    expect(await claims.claim(owner)).toBe(true);
    await claims.bindOutputs(owner, ['group-timeout']);
    const quote = quoteModelBillablePricing(
      billableProfile(),
      {
        modelKey: 'test/model',
        provider: 'replicate',
        outputs: 1,
        requests: 1,
      },
      1,
      new Date().toISOString(),
    );
    if (quote.status !== 'priced') throw new Error(quote.reason);
    await pool.query(
      `UPDATE "${schema}"."ingredients" SET "generationBilling" = $1 WHERE "id" = 'group-timeout'`,
      [
        {
          kind: 'quote-group',
          reservationId: 'group-timeout-hold',
          outputIndex: 0,
        },
      ],
    );
    await pool.query(
      `INSERT INTO "${schema}"."credit_reservations" ("id", "organizationId", "workloadType", "metadata") VALUES ($1, $2, $3, $4)`,
      [
        'group-timeout-hold',
        'org-1',
        'media-generation-group',
        {
          modelQuote: quote.snapshot,
          boundOutputIds: ['group-timeout'],
          failedOutputIds: ['group-timeout'],
          dispatchClosed: true,
          completedArtifacts: [],
        },
      ],
    );
    expect(await claims.findReplay('org-1', 'group-timeout')).toEqual({
      ingredientIds: ['group-timeout'],
    });
    expect(
      await claims.claim(context('group-timeout-duplicate', 'group-timeout')),
    ).toBe(false);
  });

  it('does not reopen a batch when just one output has a confirmed failure', async () => {
    const owner = context('partial-root', 'partial');
    await output('partial-root', IngredientStatus.FAILED, true);
    await output('partial-child');
    expect(await claims.claim(owner)).toBe(true);
    await claims.bindOutputs(owner, ['partial-child']);
    expect(await claims.findReplay('org-1', 'partial')).toEqual({
      ingredientIds: ['partial-root', 'partial-child'],
    });
    expect(await claims.claim(context('partial-duplicate', 'partial'))).toBe(
      false,
    );
    await pool.query(
      `UPDATE "${schema}"."ingredients" SET "status" = 'FAILED' WHERE "id" = 'partial-child'`,
    );
    await failure('partial-child');
    expect(await claims.findReplay('org-1', 'partial')).toBeNull();
    expect(await claims.claim(context('confirmed-retry', 'partial'))).toBe(
      true,
    );
  });

  it('fences old owners from releasing or extending a later retry', async () => {
    const old = context('old-owner', 'owner-fence');
    const next = context('new-owner', 'owner-fence');
    expect(await claims.claim(old)).toBe(true);
    await claims.releaseFailed(old);
    expect(await claims.claim(next)).toBe(true);
    await claims.releaseFailed(old);
    await expect(
      claims.bindOutputs(old, ['stale-output']),
    ).rejects.toMatchObject({
      response: { code: 'VIDEO_SUBMISSION_UNRESOLVED' },
    });
    expect(await claims.claim(context('third-owner', 'owner-fence'))).toBe(
      false,
    );
    expect(await claims.findReplay('org-1', 'owner-fence')).toEqual({
      ingredientIds: ['new-owner'],
    });
  });

  it('isolates identical source action ids between organizations', async () => {
    expect(await claims.claim(context('tenant-a', 'same-key', 'org-a'))).toBe(
      true,
    );
    expect(await claims.claim(context('tenant-b', 'same-key', 'org-b'))).toBe(
      true,
    );
    expect(await claims.findReplay('org-a', 'same-key')).toEqual({
      ingredientIds: ['tenant-a'],
    });
    expect(await claims.findReplay('org-b', 'same-key')).toEqual({
      ingredientIds: ['tenant-b'],
    });
  });

  const imageContext = (ingredientId: string, sourceActionId: string) => ({
    user: { organizationId: 'org-1' },
    createImageDto: { sourceActionId },
    ingredientData: { id: ingredientId },
    outputs: 1,
  });

  it('keeps image and video claims for the same source action apart', async () => {
    expect(await claims.claim(context('both-video', 'both'))).toBe(true);
    expect(await imageClaims.claim(imageContext('both-image', 'both'))).toBe(
      true,
    );
    expect(await claims.findReplay('org-1', 'both')).toEqual({
      ingredientIds: ['both-video'],
    });
    expect(await imageClaims.findReplay('org-1', 'both')).toEqual({
      ingredientIds: ['both-image'],
    });
  });

  it('keeps legacy failed images retryable while video outputs stay fenced', async () => {
    await output('legacy-image', IngredientStatus.FAILED);
    await pool.query(
      `UPDATE "${schema}"."ingredients" SET "sourceActionId" = 'legacy-kind', "category" = 'IMAGE' WHERE "id" = 'legacy-image'`,
    );
    expect(await imageClaims.findReplay('org-1', 'legacy-kind')).toBeNull();
    expect(
      await imageClaims.claim(imageContext('retry-image', 'legacy-kind')),
    ).toBe(true);
  });

  it('reopens an image claim only after a confirmed failure with nothing uncertain', async () => {
    const certain = imageContext('certain-image', 'image-certain');
    expect(await imageClaims.claim(certain)).toBe(true);
    await imageClaims.markSubmissionStarted(certain);
    await imageClaims.bindOutput(certain, 'certain-image');
    await output('certain-image', IngredientStatus.FAILED, true);
    await imageClaims.releaseIfUnfenced(certain);
    expect(
      await imageClaims.claim(imageContext('retry-certain', 'image-certain')),
    ).toBe(true);

    const uncertain = imageContext('uncertain-image', 'image-uncertain');
    expect(await imageClaims.claim(uncertain)).toBe(true);
    await imageClaims.markSubmissionStarted(uncertain);
    await imageClaims.bindOutput(uncertain, 'uncertain-image');
    await output('uncertain-image', IngredientStatus.PROCESSING);
    imageClaims.markUncertain(uncertain, 'uncertain-image');
    await imageClaims.releaseIfUnfenced(uncertain);
    expect(
      await imageClaims.claim(
        imageContext('retry-uncertain', 'image-uncertain'),
      ),
    ).toBe(false);
    expect(await imageClaims.isSubmissionStarted(uncertain)).toBe(true);
  });
});
