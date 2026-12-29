import {
  IngredientCategory,
  IngredientStatus,
  MetadataExtension,
} from '@genfeedai/contracts';
import { MODEL_KEYS } from '@genfeedai/contracts/constants';
import { describe, expect, it, vi } from 'vitest';
import { resolveSourceVideoEdit } from './source-video-edit.util';

const metadata = {
  duration: 5,
  width: 720,
  height: 1280,
  size: 1_000_000,
  extension: MetadataExtension.MP4,
};
const video = {
  id: 'source',
  organizationId: 'org',
  brandId: 'brand',
  category: IngredientCategory.VIDEO,
  status: IngredientStatus.GENERATED,
  isDeleted: false,
  s3Key: 'video/source',
  metadata,
};
const request = {
  organizationId: 'org',
  brandId: 'brand',
  model: MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V4_FLASH,
  dto: { sourceVideoId: 'source' },
};

// Model the database's conjunction: missing tenant/brand predicates would expose the foreign row.
function store(rows = [video]) {
  return {
    findOne: vi.fn().mockImplementation(
      async (filter: Record<string, unknown>) =>
        rows.find((row) =>
          Object.entries(filter).every(([key, value]) => {
            if (
              (key === 'status' || key === 'category') &&
              typeof value === 'object' &&
              value !== null &&
              'in' in value &&
              Array.isArray(value.in)
            )
              return value.in.includes(row[key]);
            return Object.entries(row).some(
              ([field, stored]) => field === key && stored === value,
            );
          }),
        ) ?? null,
    ),
  };
}

describe('owned source-video edit admission', () => {
  it('derives timing, aspect and input billing from stored media', async () => {
    await expect(resolveSourceVideoEdit(store(), request)).resolves.toEqual({
      sourceVideo: {
        assetId: 'source',
        durationSeconds: 5,
        width: 720,
        height: 1280,
      },
      inputDuration: 5,
    });
  });
  it('edits an avatar video like any other video', async () => {
    const avatar = { ...video, category: IngredientCategory.AVATAR };
    await expect(
      resolveSourceVideoEdit(store([avatar]), request),
    ).resolves.toMatchObject({ sourceVideo: { assetId: 'source' } });
  });
  it.each([
    { organizationId: 'foreign-org' },
    { brandId: 'foreign-brand' },
    { isDeleted: true },
    { status: IngredientStatus.PROCESSING },
    { category: IngredientCategory.IMAGE },
  ])('refuses inaccessible/unplayable source %j', (patch) => {
    return expect(
      resolveSourceVideoEdit(store([{ ...video, ...patch }]), request),
    ).rejects.toThrow('owned by this organization and brand');
  });
  it.each([
    { duration: 2.9 },
    { duration: 20.1 },
    { width: 699 },
    { height: 4554 },
    { width: 4553, height: 700 },
    { size: 0 },
    { size: 300_000_000 + 1 },
    { extension: MetadataExtension.WEBM },
  ])('rejects provider-invalid media %j', (patch) => {
    return expect(
      resolveSourceVideoEdit(
        store([{ ...video, metadata: { ...metadata, ...patch } }]),
        request,
      ),
    ).rejects.toThrow();
  });
  it('explains an oversized or out-of-range source with the shared provider limits', async () => {
    await expect(
      resolveSourceVideoEdit(
        store([{ ...video, metadata: { ...metadata, size: 301_000_000 } }]),
        request,
      ),
    ).rejects.toThrow('at most 300 MB; this one is 301 MB');
    await expect(
      resolveSourceVideoEdit(
        store([
          { ...video, metadata: { ...metadata, height: 1000, width: 2900 } },
        ]),
        request,
      ),
    ).rejects.toThrow('between 2:5 and 5:2; this one is 2900x1000');
  });
  it('includes motion references in the combined input duration', async () => {
    const reference = {
      ...video,
      id: 'motion',
      metadata: { ...metadata, duration: 8 },
    };
    await expect(
      resolveSourceVideoEdit(store([video, reference]), {
        ...request,
        dto: { sourceVideoId: 'source', videoReferences: ['motion'] },
      }),
    ).resolves.toMatchObject({ inputDuration: 13 });
    await expect(
      resolveSourceVideoEdit(
        store([
          { ...video, metadata: { ...metadata, duration: 15 } },
          reference,
        ]),
        {
          ...request,
          dto: { sourceVideoId: 'source', videoReferences: ['motion'] },
        },
      ),
    ).rejects.toThrow('total at most 20');
  });
  it.each(['foreign-org', 'foreign-brand'])(
    'refuses identity images outside the edit scope: %s',
    (foreign) => {
      const image = {
        ...video,
        id: 'identity',
        category: IngredientCategory.IMAGE,
        ...(foreign === 'foreign-org'
          ? { organizationId: foreign }
          : { brandId: foreign }),
      };
      return expect(
        resolveSourceVideoEdit(store([video, image]), {
          ...request,
          dto: { sourceVideoId: 'source', references: ['identity'] },
        }),
      ).rejects.toThrow('identity references');
    },
  );
  it('fails unsupported models before resolving source media', () =>
    expect(
      resolveSourceVideoEdit(store(), { ...request, model: 'minimax/h3' }),
    ).rejects.toThrow('Source-video editing requires'));
  it.each([{ endFrame: 'end' }, { isDraft: true }, { audioUrl: 'audio' }])(
    'rejects incompatible edit controls %j',
    (patch) =>
      expect(
        resolveSourceVideoEdit(store(), {
          ...request,
          dto: { ...request.dto, ...patch },
        }),
      ).rejects.toThrow('cannot use'),
  );
});
