import { randomUUID } from 'node:crypto';
import {
  BRAND,
  createVoiceWorld,
  HEYGEN,
  ORG,
  SCRIPT,
} from '@api/collections/voices/fixtures/voice-speech.fixture';
import { VoiceActionClaimService } from '@api/collections/voices/services/voice-action-claim.service';
import { VoicesService } from '@api/collections/voices/services/voices.service';
import { IngredientCategory, IngredientStatus } from '@genfeedai/contracts';
import { PrismaClient } from '@genfeedai/prisma';
import { testId } from '@helpers/testing/test-id.helper';
import { createMockLogger } from '@libs/logger/logger.mock';
import { PrismaPg } from '@prisma/adapter-pg';
import { CronIngredientsService } from '@workers/crons/ingredients/cron.ingredients.service';
import { readIngredientDispatches } from '@workers/crons/ingredients/timed-out-ingredient-dispatch.util';

vi.unmock('@genfeedai/prisma');
vi.unmock('@prisma/adapter-pg');

// Explicit opt-in only: an isolated migrated database, never DATABASE_URL.
const USER = testId('user');
const connectionString = process.env.BILLING_ACCOUNT_SCOPE_TEST_DATABASE_URL;

/** The claim relies on what a unique index and two writers really do. */
describe.skipIf(!connectionString)('who owns a voice request', () => {
  const db = new PrismaClient({
    adapter: new PrismaPg({ connectionString: connectionString ?? '' }),
  });
  const claims = new VoiceActionClaimService(db as never, {} as never);
  const logger = createMockLogger();
  const queue = {
    recover: async () => undefined,
    schedule: async () => undefined,
  };
  const imageJobs = { getJob: async () => undefined };
  /** The workers' clean-up of stuck media, on the same tables. */
  const cleanUp = new CronIngredientsService(
    { findFailableGeneration: async () => null } as never,
    {} as never,
    new VoicesService(db as never, logger, { get: () => undefined } as never),
    {} as never,
    {} as never,
    {} as never,
    {
      acquireLock: async () => true,
      releaseLock: async () => undefined,
    } as never,
    logger,
    queue as never,
    queue as never,
    queue as never,
    queue as never,
    db as never,
    imageJobs as never,
  );
  const [organizationId, userId] = [randomUUID(), randomUUID()];

  const voice = async (status = IngredientStatus.PROCESSING) => {
    const { id } = await db.ingredient.create({
      data: {
        category: IngredientCategory.VOICE,
        organizationId,
        status,
        userId,
      },
    });
    return id;
  };
  const action = (sourceActionId: string) => (ingredientId: string) => ({
    ingredientId,
    organizationId,
    sourceActionId,
  });
  const statusOf = async (id: string) =>
    (await db.ingredient.findFirst({ where: { id, organizationId } }))?.status;

  beforeAll(async () => {
    await db.user.create({ data: { handle: USER, id: USER } });
    await db.organization.create({
      data: { id: ORG, label: ORG, slug: ORG, userId: USER },
    });
    await db.brand.create({
      data: {
        id: BRAND,
        label: BRAND,
        organizationId: ORG,
        slug: BRAND,
        userId: USER,
      },
    });
    await db.user.create({ data: { handle: userId, id: userId } });
    await db.organization.create({
      data: {
        id: organizationId,
        label: organizationId,
        slug: organizationId,
        userId,
      },
    });
  });

  afterAll(async () => {
    await db.mediaGenerationDispatch.deleteMany({
      where: { organizationId: ORG },
    });
    await db.ingredient.deleteMany({ where: { organizationId: ORG } });
    await db.brand.deleteMany({ where: { id: BRAND } });
    await db.organization.deleteMany({ where: { id: ORG } });
    await db.user.deleteMany({ where: { id: USER } });
    await db.mediaGenerationDispatch.deleteMany({ where: { organizationId } });
    await db.ingredient.deleteMany({ where: { organizationId } });
    await db.organization.deleteMany({ where: { id: organizationId } });
    await db.user.deleteMany({ where: { id: userId } });
    await db.$disconnect();
  });

  it('is one voice, however many ask at once', async () => {
    const own = action(randomUUID());
    const ids = await Promise.all(Array.from({ length: 8 }, () => voice()));

    const owners = await Promise.all(
      ids.map((id) => claims.resolveOwner(own(id))),
    );

    expect(new Set(owners).size).toBe(1);
    expect(ids).toContain(owners[0]);
  });

  it('belongs to one organization', async () => {
    const own = action(randomUUID());
    const [ours, theirs] = [await voice(), await voice()];
    const other = randomUUID();

    expect(await claims.resolveOwner(own(ours))).toBe(ours);
    expect(
      await claims.resolveOwner({ ...own(theirs), organizationId: other }),
    ).toBe(theirs);
    expect(await claims.resolveOwner(own(theirs))).toBe(ours);

    await db.mediaGenerationDispatch.deleteMany({
      where: { organizationId: other },
    });
  });

  it('is one voice, job, provider call and charge for two requests at once', async () => {
    for (let round = 0; round < 20; round += 1) {
      const world = createVoiceWorld({ db, isQueueHeld: true });
      const request = { ...HEYGEN, sourceActionId: randomUUID() };

      const [first, second] = await Promise.all([
        world.generate(request),
        world.generate(request),
      ]);
      await world.runJobs();

      expect(second.id).toBe(first.id);
      expect(world.jobKeys()).toEqual([`voice-generation:${first.id}`]);
      expect(world.spoken).toEqual([SCRIPT]);
      expect(world.charged).toHaveLength(1);
      expect(
        await db.ingredient.findMany({
          select: { id: true, status: true },
          where: {
            isDeleted: false,
            organizationId: ORG,
            sourceActionId: request.sourceActionId,
          },
        }),
      ).toEqual([{ id: first.id, status: IngredientStatus.GENERATED }]);
    }
  });

  describe.each([
    ['HeyGen Voice', HEYGEN, 1],
    ['ElevenLabs', {}, 0],
  ] as const)('a hung voice on %s', (_, provider, charges) => {
    it.each([
      ['pending', 'claimed'],
      ['started', 'outcome-unknown'],
    ])(
      'with a %s claim fails uncharged, and a repeat makes a new one',
      async (submission, reported) => {
        const world = createVoiceWorld({ db, isQueueHeld: true });
        const request = { ...provider, sourceActionId: randomUUID() };
        const hung = await world.generate(request);
        if (submission === 'started') {
          world.isStopping = true;
          void world.runJobs();
          await vi.waitFor(() => expect(world.spoken).toHaveLength(1));
          world.isStopping = false;
        }
        world.dropJobs();
        expect(
          await db.mediaGenerationDispatch.findFirst({
            where: {
              organizationId: ORG,
              sourceActionId: request.sourceActionId,
            },
          }),
        ).toMatchObject({ ingredientId: hung.id, state: 'active', submission });
        await db.ingredient.updateMany({
          data: { createdAt: new Date(Date.now() - 60 * 60 * 1000) },
          where: { id: hung.id, organizationId: ORG },
        });

        await cleanUp.checkStuckProcessingIngredients();

        const voiceOf = (id: string) =>
          db.ingredient.findFirst({ where: { id, organizationId: ORG } });
        expect((await voiceOf(hung.id))?.status).toBe(IngredientStatus.FAILED);
        expect(world.charged).toEqual([]);
        const failed = await voiceOf(hung.id);
        expect(
          await readIngredientDispatches(
            db as never,
            imageJobs as never,
            failed ? [failed] : [],
          ),
        ).toEqual(new Map([[hung.id, { state: reported }]]));

        const repeated = await world.generate(request);
        await world.runJobs();

        expect(repeated.id).not.toBe(hung.id);
        expect((await voiceOf(repeated.id))?.status).toBe(
          IngredientStatus.GENERATED,
        );
        expect((await voiceOf(hung.id))?.status).toBe(IngredientStatus.FAILED);
        expect(world.charged).toHaveLength(charges);
      },
    );
  });

  it('passes to one new voice after a failure', async () => {
    const own = action(randomUUID());
    const failed = await voice();
    await claims.resolveOwner(own(failed));
    await db.ingredient.updateMany({
      data: { status: IngredientStatus.FAILED },
      where: { id: failed, organizationId },
    });
    const ids = await Promise.all(Array.from({ length: 4 }, () => voice()));

    const owners = await Promise.all(
      ids.map((id) => claims.resolveOwner(own(id))),
    );

    expect(new Set(owners).size).toBe(1);
    expect(ids).toContain(owners[0]);
    expect(await claims.start(own(failed))).toBe(false);
    expect(await statusOf(failed)).toBe(IngredientStatus.FAILED);
  });

  /** The same database, with `work` run once after this many statements. */
  const interruptedAfter = (statements: number, work: () => Promise<void>) => {
    let count = 0;
    const watch = <T extends object>(table: T): T =>
      new Proxy(table, {
        get: (target, name) => async (input: unknown) => {
          const run = Reflect.get(target, name) as (
            args: unknown,
          ) => Promise<unknown>;
          const result = await run(input);
          count += 1;
          if (count === statements) await work();
          return result;
        },
      });
    return new VoiceActionClaimService(
      {
        ingredient: watch(db.ingredient),
        mediaGenerationDispatch: watch(db.mediaGenerationDispatch),
      } as never,
      {} as never,
    );
  };

  describe.each([1, 2, 3, 4])(
    'interrupted after statement %i',
    (statements) => {
      it.each(['retry', 'request'] as const)(
        'the late %s and the other side never both speak',
        async (interrupted) => {
          const own = action(randomUUID());
          const old = await voice();
          await claims.resolveOwner(own(old));
          await db.ingredient.updateMany({
            data: { status: IngredientStatus.FAILED },
            where: { id: old, organizationId },
          });
          const next = await voice();
          let isOldSpeaking = false;
          let isNewSpeaking = false;
          const retry = async (service: VoiceActionClaimService) => {
            isOldSpeaking = await service.start(own(old));
          };
          const request = async (service: VoiceActionClaimService) => {
            isNewSpeaking = (await service.resolveOwner(own(next))) === next;
          };
          const [first, second] =
            interrupted === 'retry' ? [retry, request] : [request, retry];
          let hasInterrupted = false;

          await first(
            interruptedAfter(statements, async () => {
              hasInterrupted = true;
              await second(claims);
            }),
          );
          if (!hasInterrupted) await second(claims);

          expect([isOldSpeaking, isNewSpeaking].filter(Boolean)).toHaveLength(
            1,
          );
        },
      );
    },
  );
});
