import { randomUUID } from 'node:crypto';
import { VoiceActionClaimService } from '@api/collections/voices/services/voice-action-claim.service';
import { IngredientCategory, IngredientStatus } from '@genfeedai/contracts';
import { PrismaClient } from '@genfeedai/prisma';
import { PrismaPg } from '@prisma/adapter-pg';

vi.unmock('@genfeedai/prisma');
vi.unmock('@prisma/adapter-pg');

// Explicit opt-in only: an isolated migrated database, never DATABASE_URL.
const connectionString = process.env.BILLING_ACCOUNT_SCOPE_TEST_DATABASE_URL;

/** The claim relies on what a unique index and two writers really do. */
describe.skipIf(!connectionString)('who owns a voice request', () => {
  const db = new PrismaClient({
    adapter: new PrismaPg({ connectionString: connectionString ?? '' }),
  });
  const claims = new VoiceActionClaimService(db as never, {} as never);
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
