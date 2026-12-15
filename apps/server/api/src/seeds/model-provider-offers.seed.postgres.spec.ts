import { randomUUID } from 'node:crypto';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { REVIEWED_RATE_SHEET_ENTRIES } from '@genfeedai/pricing';
import { type Prisma, PrismaClient } from '@genfeedai/prisma';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { PrismaPg } from '@prisma/adapter-pg';
import { afterAll, describe, expect, it, vi } from 'vitest';
import {
  seedProviderOfferAssociations,
  seedProviderOfferRegistrations,
} from './model-provider-offers.seed';
import { seedReviewedProviderRates } from './reviewed-provider-rates-seed';

vi.unmock('@genfeedai/prisma');
vi.unmock('@prisma/adapter-pg');

// Explicit opt-in only: an isolated migrated database, never DATABASE_URL.
const connectionString = process.env.BILLING_ACCOUNT_SCOPE_TEST_DATABASE_URL;

class RolledBack<T> extends Error {
  constructor(readonly result: T) {
    super('rolled back');
  }
}

/**
 * The provider-offer reference-data sync against real Prisma and PostgreSQL.
 * Every case runs inside one transaction that is rolled back, so the global
 * model keys the sync writes never leak into other suites.
 */
describe.skipIf(!connectionString)(
  'model provider offer reference-data sync (PostgreSQL)',
  () => {
    const prisma = connectionString
      ? new PrismaClient({ adapter: new PrismaPg({ connectionString }) })
      : null;

    afterAll(async () => {
      await prisma?.$disconnect();
    });

    /** Runs `body` on a client whose writes, nested transactions included, are rolled back. */
    async function inRolledBackDatabase<T>(
      body: (db: Prisma.TransactionClient, seed: PrismaService) => Promise<T>,
    ): Promise<T> {
      if (!prisma) {
        throw new Error('BILLING_ACCOUNT_SCOPE_TEST_DATABASE_URL is required');
      }
      try {
        await prisma.$transaction(async (tx) => {
          const seed = asPrismaService(
            new Proxy(tx, {
              get: (target, property, receiver) =>
                property === '$transaction'
                  ? (callback: (client: Prisma.TransactionClient) => unknown) =>
                      callback(target)
                  : Reflect.get(target, property, receiver),
            }),
          );
          throw new RolledBack(await body(tx, seed));
        });
      } catch (error) {
        if (error instanceof RolledBack) {
          return error.result as T;
        }
        throw error;
      }
      throw new Error('The rollback transaction committed');
    }

    function seedanceRegistration(db: Prisma.TransactionClient) {
      return Promise.all([
        db.providerRoutingSetting.findUnique({
          select: { isActive: true },
          where: { provider: 'fliq' },
        }),
        db.model.findUnique({
          select: {
            isActive: true,
            isProviderVariant: true,
            isPublic: true,
            provider: true,
          },
          where: { key: 'fliq/seedance-2-0' },
        }),
      ]);
    }

    it('registers the Fliq and fal models once, with Fliq off', async () => {
      const result = await inRolledBackDatabase(async (db, seed) => ({
        first: await seedProviderOfferRegistrations(seed),
        second: await seedProviderOfferRegistrations(seed),
        state: await seedanceRegistration(db),
      }));

      // Two switches, five BeatAPI models, four Fliq models and seven fal models.
      expect(result).toEqual({
        first: 18,
        second: 0,
        state: [
          { isActive: false },
          {
            isActive: true,
            isProviderVariant: true,
            isPublic: false,
            provider: 'fliq',
          },
        ],
      });
    });

    it('promotes all five BeatAPI contracts on a fresh database with the provider switched off', async () => {
      await inRolledBackDatabase(async (db, seed) => {
        await seedProviderOfferRegistrations(seed);
        const rates = REVIEWED_RATE_SHEET_ENTRIES.filter(
          (entry) => entry.provider === 'beatapi',
        );
        expect(await seedReviewedProviderRates(seed, rates)).toBe(5);
        expect(await seedReviewedProviderRates(seed, rates)).toBe(0);
        expect(
          await db.providerRoutingSetting.findUnique({
            where: { provider: 'beatapi' },
          }),
        ).toMatchObject({ isActive: false });
        const contracts = await db.modelProviderContract.findMany({
          where: { provider: 'beatapi' },
        });
        expect(contracts).toHaveLength(5);
        for (const contract of contracts)
          expect(contract).toMatchObject({
            reviewStatus: 'approved',
            mappingStatus: 'supported',
            outputSchema: { required: ['data'] },
          });
        await db.providerRoutingSetting.update({
          where: { provider: 'beatapi' },
          data: { isActive: true },
        });
        await seedProviderOfferRegistrations(seed);
        expect(
          await db.providerRoutingSetting.findUnique({
            where: { provider: 'beatapi' },
          }),
        ).toMatchObject({ isActive: true });
      });
    });

    it('keeps the switches an operator already set', async () => {
      const result = await inRolledBackDatabase(async (db, seed) => {
        await db.providerRoutingSetting.create({
          data: { isActive: true, provider: 'fliq' },
        });
        await db.model.create({
          data: {
            category: 'video',
            endpoint: 'dreamina-seedance-2-0-260128',
            isActive: false,
            isProviderVariant: true,
            isPublic: false,
            key: 'fliq/seedance-2-0',
            label: 'Seedance 2.0 · Fliq',
            provider: 'fliq',
          },
        });
        return {
          written: await seedProviderOfferRegistrations(seed),
          state: await seedanceRegistration(db),
        };
      });

      // The BeatAPI switch and models, three Fliq models and seven fal models are new; the
      // operator's Fliq switch and Seedance 2.0 model state survive.
      expect(result).toEqual({
        written: 16,
        state: [
          { isActive: true },
          {
            isActive: false,
            isProviderVariant: true,
            isPublic: false,
            provider: 'fliq',
          },
        ],
      });
    });

    /** The Replicate Kling model, fal's copy of it, and an org that enabled fal's copy. */
    async function klingPair(
      db: Prisma.TransactionClient,
      execution: { isDefault: boolean; isProviderVariant: boolean },
    ) {
      const suffix = randomUUID();
      const userId = `offer-user-${suffix}`;
      const organizationId = `offer-org-${suffix}`;
      await db.user.create({ data: { handle: userId, id: userId } });
      await db.organization.create({
        data: {
          id: organizationId,
          label: 'Offers',
          slug: organizationId,
          userId,
        },
      });
      const logical = await db.model.create({
        data: {
          category: 'video',
          endpoint: 'kwaivgi/kling-v3-video',
          key: 'kwaivgi/kling-v3-video',
          label: 'Kling v3',
          provider: 'replicate',
        },
      });
      const source = await db.model.create({
        data: {
          category: 'video',
          endpoint: 'fal-ai/kling-video/v3/pro/text-to-video',
          key: 'fal-ai/kling-video/v3/pro',
          label: 'Kling 3.0 Pro · fal',
          provider: 'fal',
          ...execution,
        },
      });
      await db.organizationSetting.create({
        // The organization turned the provider copy on outside the catalog.
        data: {
          enabledModelKeys: ['fal-ai/kling-video/v3/pro'],
          organizationId,
        },
      });
      return { logical, organizationId, source };
    }

    async function klingAssociation(
      db: Prisma.TransactionClient,
      pair: Awaited<ReturnType<typeof klingPair>>,
    ) {
      const [offers, models, setting] = await Promise.all([
        db.modelProviderOffer.findMany({
          orderBy: { priority: 'asc' },
          select: { executionModelId: true, isActive: true, priority: true },
          where: { modelId: pair.logical.id },
        }),
        db.model.findMany({
          orderBy: { key: 'asc' },
          select: { isDefault: true, isProviderVariant: true, key: true },
          where: { id: { in: [pair.logical.id, pair.source.id] } },
        }),
        db.organizationSetting.findUnique({
          select: { disabledModelKeys: true, enabledModelKeys: true },
          where: { organizationId: pair.organizationId },
        }),
      ]);
      return {
        models,
        offers: offers.map((offer) => ({
          ...offer,
          executionModelId:
            offer.executionModelId === pair.logical.id ? 'logical' : 'source',
        })),
        setting,
      };
    }

    it('offers the catalog model through its provider copy and hands over the default and the choice each organization made', async () => {
      const result = await inRolledBackDatabase(async (db, seed) => {
        const pair = await klingPair(db, {
          isDefault: true,
          isProviderVariant: false,
        });
        return {
          first: await seedProviderOfferAssociations(seed),
          second: await seedProviderOfferAssociations(seed),
          state: await klingAssociation(db, pair),
        };
      });

      expect(result).toEqual({
        first: 3,
        second: 0,
        state: {
          models: [
            {
              isDefault: false,
              isProviderVariant: true,
              key: 'fal-ai/kling-video/v3/pro',
            },
            {
              isDefault: true,
              isProviderVariant: false,
              key: 'kwaivgi/kling-v3-video',
            },
          ],
          offers: expect.arrayContaining([
            { executionModelId: 'logical', isActive: true, priority: 0 },
            { executionModelId: 'source', isActive: true, priority: 0 },
          ]),
          setting: {
            disabledModelKeys: [],
            enabledModelKeys: [
              'fal-ai/kling-video/v3/pro',
              'kwaivgi/kling-v3-video',
            ],
          },
        },
      });
    });

    it('leaves an offer an operator disabled as it is', async () => {
      const result = await inRolledBackDatabase(async (db, seed) => {
        const pair = await klingPair(db, {
          isDefault: false,
          isProviderVariant: true,
        });
        await db.modelProviderOffer.createMany({
          data: [
            {
              executionModelId: pair.logical.id,
              modelId: pair.logical.id,
              priority: 1,
            },
            {
              executionModelId: pair.source.id,
              isActive: false,
              modelId: pair.logical.id,
              priority: 4,
            },
          ],
        });
        return {
          written: await seedProviderOfferAssociations(seed),
          state: await klingAssociation(db, pair),
        };
      });

      expect(result).toEqual({
        written: 0,
        state: {
          models: [
            {
              isDefault: false,
              isProviderVariant: true,
              key: 'fal-ai/kling-video/v3/pro',
            },
            {
              isDefault: false,
              isProviderVariant: false,
              key: 'kwaivgi/kling-v3-video',
            },
          ],
          offers: [
            { executionModelId: 'logical', isActive: true, priority: 1 },
            { executionModelId: 'source', isActive: false, priority: 4 },
          ],
          setting: {
            disabledModelKeys: [],
            enabledModelKeys: ['fal-ai/kling-video/v3/pro'],
          },
        },
      });
    });
  },
);
