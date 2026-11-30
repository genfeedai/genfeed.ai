import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { UNIFIED_MODEL_CATALOG } from '@genfeedai/contracts/constants';
import { PrismaClient } from '@genfeedai/prisma';
import type { ConfigService } from '@libs/config/config.service';
import type { LoggerService } from '@libs/logger/logger.service';
import { PrismaPg } from '@prisma/adapter-pg';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { ModelCatalogSeedService } from './model-catalog-seed.service';

vi.unmock('@genfeedai/prisma');
vi.unmock('@prisma/adapter-pg');

// Explicit opt-in only: CI provisions this fully migrated, disposable database
// for the *.postgres.spec.ts suites. Never DATABASE_URL, never a shared server.
const connectionString = process.env.BILLING_ACCOUNT_SCOPE_TEST_DATABASE_URL;
if (connectionString) {
  const url = new URL(connectionString);
  if (
    !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) ||
    !/test/i.test(url.pathname)
  ) {
    throw new Error('Model catalog proof needs a disposable local database');
  }
}

const FLAGS = [
  'hasAudioToggle',
  'hasDurationEditing',
  'hasEndFrame',
  'hasInterpolation',
  'hasNativeExtend',
  'hasResolutionOptions',
  'hasSpeech',
  'hasVideoReferences',
  'isBatchSupported',
  'isImagenModel',
  'isReferencesMandatory',
  'usesOrientation',
] as const;

// Never a category default: the registry allows one per category, and a shared
// CI database may already hold it.
const entries = UNIFIED_MODEL_CATALOG.filter((entry) => !entry.isDefault);
const omitting = entries.find((entry) =>
  FLAGS.every((flag) => entry[flag] == null),
);
const statingFalse = entries.find((entry) => entry.hasAudioToggle === false);
const statingTrue = entries.find((entry) => entry.hasSpeech === true);
const sample = [omitting, statingFalse, statingTrue].flatMap((entry) =>
  entry ? [entry] : [],
);

/**
 * The catalog is the source of truth for a model's capability flags (#11756):
 * a flag it stops stating must not survive on the production row, because the
 * v0.3.10 pricing incident was exactly a removed `hasAudioToggle: true` that
 * the sync skipped.
 */
describe.skipIf(!connectionString)(
  'model catalog capability flags (PostgreSQL)',
  () => {
    const prisma = new PrismaClient({
      adapter: new PrismaPg({ connectionString: connectionString ?? '' }),
    });
    const service = new ModelCatalogSeedService(
      prisma as unknown as PrismaService,
      {
        error: vi.fn(),
        log: vi.fn(),
        warn: vi.fn(),
      } as unknown as LoggerService,
      { get: () => 'test' } as unknown as ConfigService,
    );

    afterAll(async () => {
      await prisma.model.deleteMany({
        where: { key: { in: sample.map((entry) => entry.key) } },
      });
      await prisma.$disconnect();
    });

    it('finds an entry that omits every flag, one that states false and one that states true', () => {
      expect(sample).toHaveLength(3);
    });

    it('clears a flag the entry omits and keeps the ones it states', async () => {
      await service.reconcileCatalog(sample);
      await prisma.model.updateMany({
        data: Object.fromEntries(FLAGS.map((flag) => [flag, true])),
        where: { key: { in: sample.map((entry) => entry.key) } },
      });

      await service.reconcileCatalog(sample);

      for (const entry of sample) {
        const row = await prisma.model.findUniqueOrThrow({
          where: { key: entry.key },
        });
        expect(
          Object.fromEntries(FLAGS.map((flag) => [flag, row[flag]])),
        ).toEqual(
          Object.fromEntries(FLAGS.map((flag) => [flag, entry[flag] ?? null])),
        );
      }
    });
  },
);
