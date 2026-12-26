import { randomUUID } from 'node:crypto';
import { findModelProviderOfferQuote } from '@api/collections/models/utils/model-provider-offer-quote.util';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { UNIFIED_MODEL_CATALOG } from '@genfeedai/contracts/constants';
import {
  REVIEWED_RATE_SHEET_ENTRIES,
  setRuntimeMarginMultiplier,
} from '@genfeedai/pricing';
import { type Prisma, PrismaClient } from '@genfeedai/prisma';
import { asConfigService } from '@libs/config/config.mock';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { PrismaPg } from '@prisma/adapter-pg';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { ModelCatalogSeedService } from './model-catalog-seed.service';
import {
  FLIQ_SEEDANCE_INPUT_SCHEMA,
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

    it('installs a missing replacement without displacing an inactive default or duplicating a registered endpoint', async () => {
      await inRolledBackDatabase(async (db, seed) => {
        const service = new ModelCatalogSeedService(
          seed,
          createMockLogger(),
          asConfigService({ get: () => 'production' }),
        );
        const active = 'google/nano-banana-2.1';
        const alias = 'fal/openai/gpt-image-2';
        await db.model.create({
          data: {
            category: 'image',
            label: 'Image',
            isActive: false,
            isDefault: true,
            key: alias,
            endpoint: 'openai/gpt-image-2',
            provider: 'fal',
          },
        });
        await service.reconcileCatalog(
          UNIFIED_MODEL_CATALOG.filter((entry) =>
            [active, 'fal-ai/gpt-image-2'].includes(entry.key),
          ),
        );
        expect(
          await db.model.findUnique({ where: { key: alias } }),
        ).toMatchObject({ isDefault: true });
        expect(
          await db.model.findUnique({ where: { key: active } }),
        ).toMatchObject({ isDefault: false });
        expect(await service.retireGenerationRegistrations()).toBe(2);
        expect(
          await db.model.findUnique({ where: { key: alias } }),
        ).toMatchObject({ isDefault: false, lifecycle: 'RETIRED' });
        expect(
          await db.model.findUnique({ where: { key: active } }),
        ).toMatchObject({ isDefault: true });
      });
    });

    it('moves only a retired video default and preserves its provider receipt on repeated sync', async () => {
      await inRolledBackDatabase(async (db, seed) => {
        const service = new ModelCatalogSeedService(
          seed,
          createMockLogger(),
          asConfigService({ get: () => 'production' }),
        );
        const key = 'google/veo-3';
        const active = 'minimax/h3';
        const previous = await db.model.create({
          data: {
            key,
            endpoint: key,
            provider: 'replicate',
            category: 'video',
            label: key,
            isActive: false,
            isDefault: true,
            isPublic: false,
            reviewStatus: 'approved',
            reviewedProviderContractVersion: 'receipt-v1',
          },
        });
        await service.reconcileCatalog(
          UNIFIED_MODEL_CATALOG.filter((entry) =>
            [key, active].includes(entry.key),
          ),
        );
        expect(await service.retireGenerationRegistrations()).toBe(2);
        expect(await service.retireGenerationRegistrations()).toBe(0);
        expect(await db.model.findUnique({ where: { key } })).toMatchObject({
          id: previous.id,
          isActive: false,
          isDefault: false,
          lifecycle: 'RETIRED',
          reviewStatus: 'approved',
          reviewedProviderContractVersion: 'receipt-v1',
        });
        expect(
          await db.model.findUnique({ where: { key: active } }),
        ).toMatchObject({ isDefault: true, isPublic: true });
      });
    });

    it('retires inactive public models with approved contracts, including the original Gemini image alias', async () => {
      await inRolledBackDatabase(async (db, seed) => {
        const service = new ModelCatalogSeedService(
          seed,
          createMockLogger(),
          asConfigService({ get: () => 'production' }),
        );
        const keys = [
          'google/gemini-2.5-flash-image',
          'google/nano-banana',
          'openai/gpt-image-1.5',
          'openai/gpt-image-2',
        ];
        for (const key of keys) {
          await db.model.create({
            data: {
              key,
              endpoint: key,
              provider: 'replicate',
              category: 'image',
              label: key,
              isActive: false,
              isPublic: true,
              lifecycle:
                key === 'openai/gpt-image-1.5' ? 'RETIRED' : 'AVAILABLE',
              reviewStatus: 'approved',
              reviewedProviderContractVersion: 'receipt-v1',
            },
          });
        }
        expect(await service.retireGenerationRegistrations()).toBe(keys.length);
        for (const key of keys) {
          expect(await db.model.findUnique({ where: { key } })).toMatchObject({
            isPublic: false,
            isActive: false,
            lifecycle: 'RETIRED',
            reviewStatus: 'approved',
            reviewedProviderContractVersion: 'receipt-v1',
          });
        }
      });
    });

    it('retires inactive public aliases without clearing a live pin or unrelated hidden models', async () => {
      await inRolledBackDatabase(async (db, seed) => {
        const service = new ModelCatalogSeedService(
          seed,
          createMockLogger(),
          asConfigService({ get: () => 'production' }),
        );
        const active = 'google/nano-banana-3';
        const base = {
          category: 'image',
          label: 'Image',
          isActive: true,
          isPublic: true,
          provider: 'replicate',
        };
        await db.model.create({
          data: { ...base, key: active, endpoint: active, isDefault: true },
        });
        await db.model.create({
          data: {
            ...base,
            key: 'fal/openai/gpt-image-2/edit',
            endpoint: 'openai/gpt-image-2/edit',
            provider: 'fal',
            isActive: false,
          },
        });
        await db.model.create({
          data: {
            ...base,
            key: 'hidden',
            endpoint: 'hidden',
            cost: 0,
            isPublic: false,
          },
        });
        expect(await service.retireGenerationRegistrations()).toBe(1);
        expect(
          await db.model.findUnique({ where: { key: active } }),
        ).toMatchObject({ isDefault: true, isActive: true });
        expect(
          await db.model.findUnique({
            where: { key: 'fal/openai/gpt-image-2/edit' },
          }),
        ).toMatchObject({
          lifecycle: 'RETIRED',
          isPublic: false,
          isActive: false,
        });
        expect(
          await db.model.findUnique({ where: { key: 'hidden' } }),
        ).toMatchObject({
          lifecycle: 'AVAILABLE',
          isPublic: false,
          isActive: true,
        });
      });
    });

    it.each([
      'openai/gpt-image-1.5',
      'openai/gpt-image-2',
      'google/nano-banana',
    ])(
      'moves only the platform default from %s and preserves receipts and unrelated registrations',
      async (key) => {
        await inRolledBackDatabase(async (db, seed) => {
          const service = new ModelCatalogSeedService(
            seed,
            createMockLogger(),
            asConfigService({ get: () => 'production' }),
          );
          const active = 'google/nano-banana-2.1';
          const base = {
            category: 'image',
            isActive: true,
            isPublic: true,
            isHighlighted: true,
            label: 'Image',
          };
          const original = await db.model.create({
            data: {
              ...base,
              provider: 'replicate',
              key,
              endpoint: key,
              isDefault: true,
              cost: 18,
              reviewedProviderContractVersion: 'receipt-v1',
            },
          });
          const other = await db.model.create({
            data: {
              ...base,
              isPublic: false,
              operatorOverriddenFields: ['isActive'],
              key: 'fal-ai/nano-banana/edit',
              endpoint: 'fal-ai/nano-banana/edit',
              provider: 'fal',
              isProviderVariant: true,
            },
          });
          await db.modelProviderOffer.create({
            data: { modelId: original.id, executionModelId: other.id },
          });
          await db.model.create({
            data: {
              ...base,
              key: active,
              provider: 'replicate',
              endpoint: active,
              lifecycle: 'RECOMMENDED',
            },
          });
          await db.model.create({
            data: {
              ...base,
              key: 'fal/openai/gpt-image-2.6/flare/text-to-image',
              provider: 'fal',
              endpoint: 'openai/gpt-image-2.6/flare/text-to-image',
            },
          });
          const catalog = UNIFIED_MODEL_CATALOG.filter((entry) =>
            [key, active].includes(entry.key),
          );
          await service.reconcileCatalog(catalog);
          expect(await db.model.findUnique({ where: { key } })).toMatchObject({
            isDefault: true,
            isActive: true,
          });
          expect(await service.retireGenerationRegistrations()).toBe(4);
          await service.reconcileCatalog(catalog);
          expect(await service.retireGenerationRegistrations()).toBe(0);
          const retired = {
            isDefault: false,
            isActive: false,
            isPublic: false,
            isHighlighted: false,
            lifecycle: 'RETIRED',
          };
          expect(await db.model.findUnique({ where: { key } })).toMatchObject({
            ...retired,
            id: original.id,
            cost: 18,
            reviewedProviderContractVersion: 'receipt-v1',
          });
          expect(
            await db.model.findUnique({ where: { id: other.id } }),
          ).toMatchObject(retired);
          expect(
            await db.modelProviderOffer.findFirst({
              where: { modelId: original.id },
            }),
          ).toMatchObject({ isActive: false });
          expect(
            await db.model.findUnique({ where: { key: active } }),
          ).toMatchObject({ isActive: true, isDefault: true });
          expect(
            await db.model.findUnique({
              where: { key: 'fal/openai/gpt-image-2.6/flare/text-to-image' },
            }),
          ).toMatchObject({ isActive: true, isDefault: false });
        });
      },
    );

    it('registers the provider models once, with Replicate Kling hidden and Fliq off', async () => {
      const result = await inRolledBackDatabase(async (db, seed) => ({
        first: await seedProviderOfferRegistrations(seed),
        second: await seedProviderOfferRegistrations(seed),
        state: await seedanceRegistration(db),
        kling: await db.model.findUnique({
          where: { key: 'kwaivgi/kling-v4.5-preview' },
          select: {
            isActive: true,
            isPublic: true,
            isProviderVariant: true,
            provider: true,
            hasSpeech: true,
            hasAudioToggle: true,
            maxReferences: true,
          },
        }),
      }));

      // Two switches, five BeatAPI models, five Fliq, thirteen fal and three Replicate.
      expect(result).toEqual({
        first: 28,
        kling: {
          isActive: true,
          isPublic: false,
          isProviderVariant: true,
          provider: 'replicate',
          hasSpeech: true,
          hasAudioToggle: false,
          maxReferences: 1,
        },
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

    it('reuses an approved public Kling 4.5 row and routes both keys after two syncs', async () => {
      setRuntimeMarginMultiplier(1.5);
      await inRolledBackDatabase(async (db, seed) => {
        const endpoint = 'kling/v4.5-preview/text-to-video';
        const logical = 'fal/kling/v4.5-preview/text-to-video';
        const key = 'kwaivgi/kling-v4.5-preview';
        await db.model.create({
          data: {
            key: logical,
            endpoint,
            label: 'Kling 4.5 Preview',
            category: 'video',
            provider: 'fal',
          },
        });
        await seedProviderOfferRegistrations(seed);
        const rates = REVIEWED_RATE_SHEET_ENTRIES.filter(
          (row) => row.endpoint === key || row.endpoint === endpoint,
        );
        expect(await seedReviewedProviderRates(seed, rates)).toBe(2);
        const approved = await db.model.update({
          where: { key },
          data: {
            isPublic: true,
            isProviderVariant: false,
            reviewedBy: 'operator',
            reviewStatus: 'approved',
            isDiscovered: true,
          },
        });
        await db.modelProviderContract.updateMany({
          where: { modelId: approved.id },
          data: { reviewedBy: 'operator' },
        });
        for (let pass = 0; pass < 2; pass++) {
          expect(await seedProviderOfferRegistrations(seed)).toBe(0);
          expect(await seedReviewedProviderRates(seed, rates)).toBe(0);
          expect(await seedProviderOfferAssociations(seed)).toBe(
            pass === 0 ? 3 : 0,
          );
        }
        expect(await db.model.findUnique({ where: { key } })).toMatchObject({
          id: approved.id,
          reviewedProviderContractVersion:
            approved.reviewedProviderContractVersion,
          reviewStatus: 'approved',
          reviewedBy: 'operator',
          isPublic: true,
          isProviderVariant: true,
        });
        expect(
          await db.model.count({
            where: {
              key: { in: [key, logical] },
              isPublic: true,
              isProviderVariant: false,
            },
          }),
        ).toBe(1);
        for (const requested of [key, logical]) {
          const quote = await findModelProviderOfferQuote(
            seed,
            requested,
            undefined,
            {
              duration: 10,
              providerInput: {
                prompt: 'Ocean waves',
                duration: 10,
                resolution: '1080p',
                [requested === key ? 'start_image' : 'start_image_url']:
                  'https://example.org/first.jpg',
              },
            },
          );
          expect(quote?.routedDispatch).toMatchObject({
            provider: 'replicate',
            fallback: { provider: 'fal', providerCostUsd: 2.46 },
          });
        }
      });
    });

    it('promotes the uncurated direct HeyGen row once, then respects provider deactivation', async () => {
      await inRolledBackDatabase(async (db, seed) => {
        const endpoint = 'heygen/heygen-video/text-to-video';
        const key = 'fal/heygen/heygen-video/text-to-video';
        const direct = 'heygen/heygen-video-1';
        await db.model.createMany({
          data: [
            {
              key,
              endpoint,
              provider: 'fal',
              category: 'video',
              label: 'HeyGen Video 1',
            },
            {
              key: direct,
              endpoint: direct,
              provider: 'heygen',
              category: 'video',
              label: 'HeyGen Video',
              isPublic: false,
              isActive: false,
              cost: 0,
            },
          ],
        });
        const rates = REVIEWED_RATE_SHEET_ENTRIES.filter(
          (row) => row.endpoint === endpoint || row.endpoint === direct,
        );
        expect(await seedReviewedProviderRates(seed, rates)).toBe(2);
        await seedProviderOfferAssociations(seed);
        const row = await db.model.findUniqueOrThrow({
          where: { key: direct },
        });
        expect(row).toMatchObject({
          isActive: true,
          isProviderVariant: true,
          isPublic: false,
        });
        const quote = await findModelProviderOfferQuote(seed, key, undefined, {
          duration: 10,
          providerInput: {
            prompt: 'Dance',
            duration: 10,
            resolution: '1080p',
            prompt_enhancement: 'disabled',
            image_url: 'https://example.org/dance.jpg',
          },
        });
        expect(
          new Set([quote?.provider, quote?.routedDispatch?.fallback?.provider]),
        ).toEqual(new Set(['fal', 'heygen']));
        await db.model.update({
          where: { key: direct },
          data: { isActive: false },
        });
        await seedProviderOfferAssociations(seed);
        expect(
          await db.model.findUnique({ where: { key: direct } }),
        ).toMatchObject({ isActive: false });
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

    it('quotes Seedance and Seedream after an operator enables Fliq', async () => {
      setRuntimeMarginMultiplier(3.33);
      await inRolledBackDatabase(async (db, seed) => {
        const video = 'bytedance/seedance-2.5';
        const image = 'fal-ai/seedream-5.5';
        await db.model.createMany({
          data: [
            {
              key: video,
              endpoint: video,
              category: 'video',
              label: video,
              provider: 'replicate',
              isActive: true,
            },
            {
              key: image,
              endpoint: image,
              category: 'image',
              label: image,
              provider: 'fal',
              isActive: true,
            },
          ],
        });
        await seedProviderOfferRegistrations(seed);
        const rates = REVIEWED_RATE_SHEET_ENTRIES.filter(
          (entry) => entry.provider === 'fliq',
        );
        expect(await seedReviewedProviderRates(seed, rates)).toBe(5);
        expect(await seedReviewedProviderRates(seed, rates)).toBe(0);
        await seedProviderOfferAssociations(seed);
        const clip = {
          providerInput: {
            prompt: 'Sunrise',
            resolution: '720p',
            duration: 6,
            image: 'https://example.com/first.png',
          },
        };
        await expect(
          findModelProviderOfferQuote(seed, video, undefined, clip),
        ).rejects.toThrow('No active provider offer');
        await db.providerRoutingSetting.update({
          where: { provider: 'fliq' },
          data: { isActive: true },
        });
        const videoQuote = await findModelProviderOfferQuote(
          seed,
          video,
          undefined,
          clip,
        );
        expect(videoQuote).toMatchObject({
          provider: 'fliq',
          preparedProviderInput: { ...clip.providerInput, ratio: 'adaptive' },
          routedDispatch: { endpoint: 'dreamina-seedance-2-5-260628' },
        });
        const tiers = [
          [1024, '1K'],
          [1536, '1.5K'],
          [2048, '2K'],
        ] as const;
        for (const [width, resolution] of tiers) {
          const quote = await findModelProviderOfferQuote(
            seed,
            image,
            undefined,
            { width, height: width, outputs: 1 },
          );
          expect(quote).toMatchObject({
            provider: 'fliq',
            preparedProviderInput: { resolution, size: `${width}x${width}` },
          });
        }
      });
    });

    it('refreshes a rate-sheet Seedance schema once and preserves the switch', async () => {
      await inRolledBackDatabase(async (db, seed) => {
        await seedProviderOfferRegistrations(seed);
        const endpoint = 'dreamina-seedance-2-0-260128';
        const rates = REVIEWED_RATE_SHEET_ENTRIES.filter(
          (entry) => entry.endpoint === endpoint && entry.provider === 'fliq',
        );
        await seedReviewedProviderRates(seed, rates);
        const schema = FLIQ_SEEDANCE_INPUT_SCHEMA;
        const { prompt, generate_audio, resolution, ratio, duration } =
          schema.properties;
        const textInput = {
          ...schema,
          properties: { prompt, generate_audio, resolution, ratio, duration },
        };
        await db.modelProviderContract.updateMany({
          where: { provider: 'fliq', endpoint },
          data: { inputSchema: textInput },
        });
        await db.model.update({
          where: { key: 'fliq/seedance-2-0' },
          data: { providerInputSchema: textInput, isActive: false },
        });
        expect(await seedReviewedProviderRates(seed, rates)).toBe(1);
        expect(await seedReviewedProviderRates(seed, rates)).toBe(0);
        expect(
          await db.model.findUnique({ where: { key: 'fliq/seedance-2-0' } }),
        ).toMatchObject({ providerInputSchema: schema, isActive: false });

        // An interrupted sync: the contract is updated, the model still has the
        // old fields.
        const where = { provider: 'fliq', endpoint };
        await db.model.update({
          where: { key: 'fliq/seedance-2-0' },
          data: { providerInputSchema: textInput },
        });
        await db.modelProviderContract.updateMany({
          where,
          data: { reviewedBy: 'operator' },
        });
        expect(await seedReviewedProviderRates(seed, rates)).toBe(0);
        await db.modelProviderContract.updateMany({
          where,
          data: { reviewedBy: 'rate-sheet' },
        });
        expect(await seedReviewedProviderRates(seed, rates)).toBe(1);
        expect(await seedReviewedProviderRates(seed, rates)).toBe(0);
        expect(
          await db.model.findUnique({ where: { key: 'fliq/seedance-2-0' } }),
        ).toMatchObject({ providerInputSchema: schema, isActive: false });
      });
    });

    it('keeps an operator review recorded while a schema refresh is running', async () => {
      await inRolledBackDatabase(async (db, seed) => {
        await seedProviderOfferRegistrations(seed);
        const where = {
          endpoint: 'dreamina-seedance-2-0-260128',
          provider: 'fliq',
        };
        const rates = REVIEWED_RATE_SHEET_ENTRIES.filter(
          (entry) =>
            entry.endpoint === where.endpoint && entry.provider === 'fliq',
        );
        await seedReviewedProviderRates(seed, rates);
        const { prompt, duration } = FLIQ_SEEDANCE_INPUT_SCHEMA.properties;
        const oldSchema = {
          ...FLIQ_SEEDANCE_INPUT_SCHEMA,
          properties: { prompt, duration },
        };
        await db.modelProviderContract.updateMany({
          data: { inputSchema: oldSchema },
          where,
        });
        await db.model.update({
          data: { providerInputSchema: oldSchema },
          where: { key: 'fliq/seedance-2-0' },
        });

        const operatorReview = {
          pricing: { note: 'operator pricing' },
          reviewedAt: new Date('2030-01-01T00:00:00.000Z'),
          reviewedBy: 'operator',
          reviewStatus: 'approved',
        };
        // The operator approves right after the sync has read the contract.
        const contracts = new Proxy(db.modelProviderContract, {
          get: (target, property, receiver) =>
            property === 'findUnique'
              ? async (
                  args: Prisma.ModelProviderContractFindUniqueArgs,
                ): Promise<unknown> => {
                  const read = await target.findUnique(args);
                  await target.updateMany({ data: operatorReview, where });
                  return read;
                }
              : Reflect.get(target, property, receiver),
        });
        const racing = asPrismaService(
          new Proxy(db, {
            get: (target, property, receiver) =>
              property === 'modelProviderContract'
                ? contracts
                : Reflect.get(target, property, receiver),
          }),
        );

        expect(await seedReviewedProviderRates(racing, rates)).toBe(0);
        expect(
          await db.modelProviderContract.findFirst({ where }),
        ).toMatchObject({ ...operatorReview, inputSchema: oldSchema });
        expect(
          await db.model.findUnique({ where: { key: 'fliq/seedance-2-0' } }),
        ).toMatchObject({ providerInputSchema: oldSchema });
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

      // The BeatAPI switch and models, four Fliq, thirteen fal and three Replicate are new. The
      // operator's Fliq switch and Seedance 2.0 model state survive.
      expect(result).toEqual({
        written: 26,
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
