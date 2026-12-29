import type {
  ResolvedSource,
  ResolvedSourceMedia,
} from '@api/collections/content-runs/services/brand-remix-runs.types';
import { BrandRemixSourceMediaService } from '@api/collections/content-runs/services/brand-remix-source-media.service';
import { IngredientsService } from '@api/collections/ingredients/services/ingredients.service';
import { MetadataService } from '@api/collections/metadata/services/metadata.service';
import type { FilesClientService } from '@api/services/files-microservice/client/files-client.service';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { SharedService } from '@api/shared/services/shared/shared.service';
import {
  createInMemoryPrisma,
  createInMemoryTables,
  type Row,
} from '@api/shared/testing/in-memory-tables';
import { IngredientCategory, IngredientStatus } from '@genfeedai/contracts';
import { BrandRemixAdPlatform } from '@genfeedai/contracts/api-types/contracts/brand-remix-run.contract';
import { createMockLogger } from '@libs/logger/logger.mock';
import type { ModuleRef } from '@nestjs/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.unmock('@genfeedai/prisma');

// The Library refuses ownership IDs that are not shaped like database IDs.
const ORG = 'corganization000000000001';
const BRAND = 'cbrand0000000000000000001';
const USER = 'cuser00000000000000000001';

const source: ResolvedSource & { sourceMedia: ResolvedSourceMedia } = {
  recommendedOutputKind: 'video',
  snapshot: {
    capturedAt: '2026-09-10T12:00:00.000Z',
    evidence: [],
    metrics: {},
    pattern: {},
    platform: BrandRemixAdPlatform.TIKTOK,
    selector: { kind: 'saved_ad', savedAdId: 'saved-ad-1' },
    sourceId: 'saved-ad-1',
    title: 'Winning ad',
  },
  sourceMedia: {
    importPolicy: 'permitted',
    importPermissionRef: 'permission-1',
    existingAssetIds: [],
    imageUrls: ['https://cdn.example/still.jpg?exp=1'],
    videoUrls: ['https://cdn.example/ad.mp4?token=keep-me'],
  },
};
type Selector = ResolvedSource['snapshot']['selector'];
const OWNED: Selector = { kind: 'owned_post', postId: 'post-1' };
const IMPORTED: Selector = {
  importedSourceId: 'csource00000001',
  kind: 'imported_source',
};

/** The source as given, with other media or picked another way. */
const sourceWith = (
  media: Partial<ResolvedSourceMedia> = {},
  selector: Selector = source.snapshot.selector,
): ResolvedSource => ({
  ...source,
  snapshot: { ...source.snapshot, selector },
  sourceMedia: { ...source.sourceMedia, ...media },
});

/** The Library tables and services are real; only file storage is a fake. */
function createWorld() {
  const tables = createInMemoryTables({
    relations: {
      ingredient: {
        metadata: { from: 'metadataId', table: 'metadata', to: 'id' },
      },
    },
  });
  const world = {
    /** Runs before each query, as `ingredient.create`; throw to fail it. */
    onQuery: (_statement: string): void => {},
    /** What storage answers; throw to fail the copy. */
    store: (): { s3Key?: string } => ({ s3Key: 'ingredients/videos/token' }),
  };
  const prisma = createInMemoryPrisma(tables, {
    onQuery: (statement) => world.onQuery(statement),
  }) as PrismaService;
  const logger = createMockLogger({
    error: (message: string) => errors.push(message),
  });
  const errors: string[] = [];
  const uploads: unknown[][] = [];
  const services = new Map<unknown, unknown>();
  const moduleRef = {
    get: (token: unknown) => services.get(token),
  } as unknown as ModuleRef;
  services.set(
    IngredientsService,
    new IngredientsService(prisma, logger, moduleRef),
  );
  services.set(MetadataService, new MetadataService(prisma, logger));
  const service = new BrandRemixSourceMediaService(
    prisma,
    {
      uploadToS3: async (...args: unknown[]) => {
        uploads.push(args);
        return world.store();
      },
    } as unknown as FilesClientService,
    new SharedService(moduleRef),
    logger,
  );
  return {
    errors,
    ingest: (from: ResolvedSource = source) =>
      service.ingest({
        brandId: BRAND,
        organizationId: ORG,
        source: from,
        userId: USER,
      }),
    rows: () => tables.table('ingredient'),
    seed: (columns: Row) =>
      tables.insert('ingredient', {
        brandId: BRAND,
        category: 'VIDEO',
        organizationId: ORG,
        status: IngredientStatus.UPLOADED,
        ...columns,
      }),
    tables,
    uploads,
    world,
  };
}

const CACHED = `remix-source:${BRAND}:saved_ad:saved-ad-1`;

describe('BrandRemixSourceMediaService', () => {
  let h: ReturnType<typeof createWorld>;

  beforeEach(() => {
    h = createWorld();
  });

  it('does nothing for a source with no downloadable media', async () => {
    const result = await h.ingest(sourceWith({ imageUrls: [], videoUrls: [] }));

    expect(result).toEqual({ status: 'skipped' });
    expect(h.rows()).toEqual([]);
    expect(h.uploads).toEqual([]);
  });

  it('copies the source video into the Library of the brand', async () => {
    const result = await h.ingest();

    const [row] = h.rows();
    expect(result).toEqual({
      assetId: row.id,
      category: IngredientCategory.VIDEO,
      status: 'saved',
    });
    expect(row).toMatchObject({
      brandId: BRAND,
      category: 'VIDEO',
      organizationId: ORG,
      origin: 'IMPORTED',
      s3Key: 'ingredients/videos/token',
      scope: 'BRAND',
      sourceActionId: CACHED,
      status: 'UPLOADED',
      userId: USER,
    });
    expect(row.generationSource ?? null).toBeNull();
    expect(h.tables.table('metadata')).toMatchObject([
      { id: row.metadataId, label: 'Winning ad' },
    ]);
    expect(h.uploads).toEqual([
      [
        row.id,
        'videos',
        { type: 'url', url: 'https://cdn.example/ad.mp4?token=keep-me' },
      ],
    ]);
  });

  it('copies the still image of a source without a video', async () => {
    h.world.store = () => ({});

    const result = await h.ingest(sourceWith({ videoUrls: [] }));

    expect(result).toMatchObject({
      category: IngredientCategory.IMAGE,
      status: 'saved',
    });
    expect(h.rows()).toMatchObject([{ category: 'IMAGE', status: 'UPLOADED' }]);
    expect(h.uploads).toMatchObject([
      [
        h.rows()[0].id,
        'images',
        { url: 'https://cdn.example/still.jpg?exp=1' },
      ],
    ]);
  });

  it('copies a source once and returns the same asset the next time', async () => {
    const first = await h.ingest();
    const second = await h.ingest();

    expect(second).toEqual(first);
    expect(h.rows()).toHaveLength(1);
    expect(h.uploads).toHaveLength(1);
  });

  it.each<[string, Row]>([
    ['of another organization', { organizationId: 'org-2' }],
    ['of another brand', { brandId: 'brand-2' }],
    ['that was deleted', { isDeleted: true }],
    ['that never finished', { status: IngredientStatus.PROCESSING }],
    ['that failed', { status: IngredientStatus.FAILED }],
    ['that is not an image or a video', { category: 'MUSIC' }],
  ])('does not reuse a copy %s', async (_name, columns) => {
    h.seed({ id: 'earlier', sourceActionId: CACHED, ...columns });

    const result = await h.ingest();

    expect(result).toMatchObject({ status: 'saved' });
    expect(result).not.toMatchObject({ assetId: 'earlier' });
    expect(h.uploads).toHaveLength(1);
  });

  it.each<[Partial<ResolvedSourceMedia>, string]>([
    [{ importPolicy: undefined }, 'import_not_permitted'],
    [{ importPolicy: 'unknown' }, 'import_not_permitted'],
    [{ importPolicy: 'embed_only' }, 'embed_only'],
    [{ importPermissionRef: '' }, 'import_not_permitted'],
    [
      { importPermissionRef: 'https://cdn.example/permission' },
      'import_not_permitted',
    ],
    [{ importExpiresAt: '2000-01-01T00:00:00.000Z' }, 'expired'],
    [{ importExpiresAt: 'invalid' }, 'expired'],
    [{ importExpiresAt: '2999-01-01' }, 'expired'],
    [
      { imageUrls: [], videoUrls: ['file:///private/video.mp4'] },
      'invalid_asset',
    ],
  ])(
    'hands out no copy, not even an earlier one, for %j',
    async (media, reason) => {
      h.seed({ id: 'earlier', sourceActionId: CACHED });

      const result = await h.ingest(sourceWith(media));

      expect(result).toEqual({ reason, status: 'unavailable' });
      expect(h.rows()).toHaveLength(1);
      expect(h.uploads).toEqual([]);
    },
  );

  it('copies a source whose permission has not expired yet', async () => {
    const result = await h.ingest(
      sourceWith({ importExpiresAt: '2999-01-01T00:00:00.000Z' }),
    );

    expect(result).toMatchObject({ status: 'saved' });
    expect(h.uploads).toHaveLength(1);
  });

  it('never copies the media of an own post that names no asset', async () => {
    const result = await h.ingest(sourceWith({}, OWNED));

    expect(result).toEqual({ reason: 'invalid_asset', status: 'unavailable' });
    expect(h.uploads).toEqual([]);
  });

  it('never copies an embed-only imported source', async () => {
    const result = await h.ingest(
      sourceWith(
        {
          imageUrls: [],
          importPolicy: 'embed_only',
          videoUrls: ['https://www.youtube.com/watch?v=abc123'],
        },
        IMPORTED,
      ),
    );

    expect(result).toEqual({ reason: 'embed_only', status: 'unavailable' });
    expect(h.uploads).toEqual([]);
  });

  it.each([
    [OWNED, 'IMAGE', IngredientCategory.IMAGE],
    [OWNED, 'VIDEO', IngredientCategory.VIDEO],
    [OWNED, 'AVATAR', IngredientCategory.VIDEO],
    [IMPORTED, 'IMAGE', IngredientCategory.IMAGE],
  ])(
    'uses the Library asset a source already has (%j, %s) without copying',
    async (selector, stored, category) => {
      h.seed({ category: stored, id: 'owned-1' });

      const result = await h.ingest(
        sourceWith(
          { existingAssetIds: ['owned-1'], importPolicy: 'unknown' },
          selector,
        ),
      );

      expect(result).toEqual({
        assetId: 'owned-1',
        category,
        status: 'saved',
      });
      expect(h.uploads).toEqual([]);
    },
  );

  it.each<[string, Row]>([
    ['of another organization', { organizationId: 'org-2' }],
    ['of another brand', { brandId: 'brand-2' }],
    ['that was deleted', { isDeleted: true }],
    ['that is still processing', { status: IngredientStatus.PROCESSING }],
    ['that is music', { category: 'MUSIC' }],
  ])(
    'refuses an asset %s and copies nothing instead',
    async (_name, columns) => {
      h.seed({ id: 'owned-1', ...columns });

      const result = await h.ingest(
        sourceWith({ existingAssetIds: ['owned-1'] }, OWNED),
      );

      expect(result).toEqual({
        reason: 'invalid_asset',
        status: 'unavailable',
      });
      expect(h.rows()).toHaveLength(1);
      expect(h.uploads).toEqual([]);
    },
  );

  it('refuses an asset ID that comes with a source the brand does not own', async () => {
    h.seed({ id: 'owned-1' });

    const result = await h.ingest(
      sourceWith({ existingAssetIds: ['owned-1'] }),
    );

    expect(result).toEqual({ reason: 'invalid_asset', status: 'unavailable' });
    expect(h.uploads).toEqual([]);
  });

  it('marks the asset failed when storage cannot copy the file, and copies again later', async () => {
    const { store } = h.world;
    h.world.store = () => {
      throw new Error('cdn gone');
    };

    const failed = await h.ingest();

    expect(failed).toEqual({ reason: 'copy_failed', status: 'unavailable' });
    expect(h.rows()).toMatchObject([{ status: 'FAILED' }]);
    expect(h.errors).toEqual(['Remix source media could not be persisted']);

    h.world.store = store;

    expect(await h.ingest()).toMatchObject({ status: 'saved' });
    expect(h.rows().map((row) => row.status)).toEqual(['FAILED', 'UPLOADED']);
  });

  it('copies nothing when the Library entry cannot be created', async () => {
    h.world.onQuery = (statement) => {
      if (statement === 'ingredient.create') throw new Error('write failed');
    };

    const result = await h.ingest();

    expect(result).toEqual({ reason: 'copy_failed', status: 'unavailable' });
    expect(h.uploads).toEqual([]);
  });

  it('does not report an asset saved when it was deleted during the copy', async () => {
    h.world.store = () => {
      h.rows()[0].isDeleted = true;
      return { s3Key: 'late' };
    };

    const result = await h.ingest();

    expect(result).toEqual({ reason: 'copy_failed', status: 'unavailable' });
    expect(h.rows()).toMatchObject([{ isDeleted: true, status: 'PROCESSING' }]);
    expect(h.rows()[0].s3Key ?? null).toBeNull();
  });

  it('still answers when the failure cannot be stored either', async () => {
    h.world.onQuery = (statement) => {
      if (statement === 'ingredient.updateMany') throw new Error('db down');
    };

    const result = await h.ingest();

    expect(result).toEqual({ reason: 'copy_failed', status: 'unavailable' });
    expect(h.errors).toEqual([
      'Remix source failure status could not be persisted',
      'Remix source media could not be persisted',
    ]);
  });
});
