import { ASSET_ORIGIN_GENERATION_PENDING } from '@api/collections/assets/constants/asset-origin.constant';
import { BRAND_KIT_RESOLVED_REFERENCE_LIMIT } from '@api/collections/brands/constants/brand-kit-assets.constant';
import { BrandKitAssetsService } from '@api/collections/brands/services/brand-kit-assets.service';
import type { CacheInvalidationService } from '@api/common/services/cache-invalidation.service';
import type { FilesClientService } from '@api/services/files-microservice/client/files-client.service';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { BrandKitSlot } from '@genfeedai/contracts';
import type { ConfigService } from '@libs/config/config.service';
import { beforeEach, describe, expect, it, vi } from 'vitest';

type RankedAssetRow = {
  category: string;
  cloudObjectKey: string | null;
  displayName: string | null;
  id: string;
  kitSlot: string | null;
  mimeType: string | null;
  parentBrandId: string | null;
  referenceCategory: string | null;
};

/** The interpolated SQL, flattened so a test can assert on its shape. */
function readSql(call: unknown[]): string {
  return (call[0] as TemplateStringsArray).join(' ? ');
}

function readBindings(call: unknown[]): unknown[] {
  return call.slice(1);
}

function rankedRow(overrides: Partial<RankedAssetRow>): RankedAssetRow {
  return {
    category: 'LOGO',
    cloudObjectKey: null,
    displayName: null,
    id: 'asset-1',
    kitSlot: null,
    mimeType: null,
    parentBrandId: 'brand-1',
    referenceCategory: null,
    ...overrides,
  };
}

describe('BrandKitAssetsService.resolveBrandKitAssets', () => {
  let queryRaw: ReturnType<typeof vi.fn>;
  let service: BrandKitAssetsService;

  beforeEach(() => {
    queryRaw = vi.fn().mockResolvedValue([]);
    service = new BrandKitAssetsService(
      { $queryRaw: queryRaw } as unknown as PrismaService,
      {} as unknown as CacheInvalidationService,
      {} as unknown as FilesClientService,
      { cdnUrl: 'https://cdn.example.com' } as unknown as ConfigService,
    );
  });

  it('scopes the read to the brand, the organization and live assets', async () => {
    await service.resolveBrandKitAssets('brand-1', 'org-1');

    expect(queryRaw).toHaveBeenCalledTimes(1);

    const sql = readSql(queryRaw.mock.calls[0]);
    expect(sql).toContain('"isDeleted" = false');
    expect(sql).toContain(`"parentType" = 'BRAND'::"AssetParent"`);
    expect(sql).toContain('"parentOrgId" =');
    expect(sql).toContain('"parentBrandId" = ANY(');
    expect(sql).toContain('"category" = ANY( ? ::"AssetCategory"[])');
    expect(readBindings(queryRaw.mock.calls[0])).toEqual([
      'org-1',
      ASSET_ORIGIN_GENERATION_PENDING,
      ['brand-1'],
      ['LOGO', 'BANNER', 'REFERENCE'],
      'REFERENCE',
      BRAND_KIT_RESOLVED_REFERENCE_LIMIT,
    ]);
  });

  it.each([
    ['', '/logos/asset-logo'],
    ['https://cdn.example.com', 'https://cdn.example.com/logos/asset-logo'],
    ['https://cdn.example.com/', 'https://cdn.example.com/logos/asset-logo'],
  ])('normalizes the CDN base %j', async (cdnUrl, expectedUrl) => {
    queryRaw.mockResolvedValueOnce([
      rankedRow({
        cloudObjectKey: '/logos/asset-logo',
        displayName: 'Wordmark',
        id: 'asset-logo',
        mimeType: 'image/png',
      }),
    ]);
    service = new BrandKitAssetsService(
      { $queryRaw: queryRaw } as unknown as PrismaService,
      {} as unknown as CacheInvalidationService,
      {} as unknown as FilesClientService,
      { cdnUrl } as unknown as ConfigService,
    );

    const assets = await service.resolveBrandKitAssets('brand-1', 'org-1');

    expect(assets.logo?.url).toBe(expectedUrl);
  });

  it('falls back to the canonical key shape when no object key was recorded', async () => {
    queryRaw.mockResolvedValueOnce([rankedRow({ id: 'asset-logo' })]);

    const assets = await service.resolveBrandKitAssets('brand-1', 'org-1');

    expect(assets.logo?.url).toBe('https://cdn.example.com/logos/asset-logo');
    expect(assets.logo?.mimeType).toBeUndefined();
  });

  it('keeps private starters out of the resolved kit even alongside the master banner', async () => {
    queryRaw.mockResolvedValueOnce([
      rankedRow({
        category: 'WARMUP_STARTER',
        id: 'starter',
        cloudObjectKey: 'references/starter',
      }),
      rankedRow({ category: 'BANNER', id: 'master', kitSlot: 'BANNER_MASTER' }),
    ]);
    const kit = await service.resolveBrandKitAssets('brand-1', 'org-1');
    expect(kit.banner?.id).toBe('master');
    expect(kit.banners?.map((banner) => banner.id)).toEqual(['master']);
    expect(kit.references).toEqual([]);
    expect(kit.logos).toBeUndefined();
  });

  it('selects the newest logo and banner deterministically', async () => {
    queryRaw.mockResolvedValueOnce([
      rankedRow({ cloudObjectKey: 'logos/newest-logo', id: 'newest-logo' }),
      rankedRow({
        category: 'BANNER',
        cloudObjectKey: 'banners/newest-banner',
        id: 'newest-banner',
      }),
    ]);

    const assets = await service.resolveBrandKitAssets('brand-1', 'org-1');

    expect(assets.logo?.id).toBe('newest-logo');
    expect(assets.banner?.id).toBe('newest-banner');
    expect(readSql(queryRaw.mock.calls[0])).toContain(
      'ORDER BY asset."updatedAt" DESC, asset."id" ASC',
    );
  });

  it('keeps the configured number of newest references in deterministic order', async () => {
    queryRaw.mockResolvedValueOnce(
      Array.from({ length: BRAND_KIT_RESOLVED_REFERENCE_LIMIT }, (_, index) =>
        rankedRow({
          category: 'REFERENCE',
          cloudObjectKey: `references/ref-${index + 1}`,
          id: `ref-${index + 1}`,
        }),
      ),
    );

    const assets = await service.resolveBrandKitAssets('brand-1', 'org-1');

    expect(assets.references).toHaveLength(BRAND_KIT_RESOLVED_REFERENCE_LIMIT);
    expect(assets.references.map((reference) => reference.id)).toEqual(
      Array.from(
        { length: BRAND_KIT_RESOLVED_REFERENCE_LIMIT },
        (_, index) => `ref-${index + 1}`,
      ),
    );
  });

  it('returns an empty kit when the brand has no assets', async () => {
    const assets = await service.resolveBrandKitAssets('brand-1', 'org-1');

    expect(assets).toEqual({ references: [] });
  });
});

describe('BrandKitAssetsService.resolveBrandKitAssetsForBrands', () => {
  let queryRaw: ReturnType<typeof vi.fn>;
  let service: BrandKitAssetsService;

  beforeEach(() => {
    queryRaw = vi.fn().mockResolvedValue([]);
    service = new BrandKitAssetsService(
      { $queryRaw: queryRaw } as unknown as PrismaService,
      {} as unknown as CacheInvalidationService,
      {} as unknown as FilesClientService,
      { cdnUrl: 'https://cdn.example.com' } as unknown as ConfigService,
    );
  });

  it('resolves every brand in one query instead of one read per brand', async () => {
    await service.resolveBrandKitAssetsForBrands(
      ['brand-1', 'brand-2', 'brand-1'],
      'org-1',
    );

    expect(queryRaw).toHaveBeenCalledTimes(1);
    expect(readBindings(queryRaw.mock.calls[0])[2]).toEqual([
      'brand-1',
      'brand-2',
    ]);
  });

  it('bounds each role per brand inside the query', async () => {
    await service.resolveBrandKitAssetsForBrands(
      ['brand-1', 'brand-2'],
      'org-1',
    );

    const sql = readSql(queryRaw.mock.calls[0]);
    expect(sql).toContain('categorized."slotKey"');
    expect(sql).toContain('COALESCE(asset."kitSlot"::text, \'LOGO_PRIMARY\')');
    expect(sql).toContain(
      'COALESCE(asset."referenceCategory"::text, \'STYLE\')',
    );
    expect(sql).toContain('AND categorized."categoryRank" = 1');
    expect(sql).toContain("WHEN 'FACE' THEN 0");
    expect(sql).toContain("WHEN 'PRODUCT' THEN 1");
    expect(sql).toContain('ROW_NUMBER()');
    expect(sql).toContain('ranked."roleRank" <= CASE');
    // The reference cap is per brand, not a global `take` one brand can starve.
    expect(readBindings(queryRaw.mock.calls[0]).at(-1)).toBe(
      BRAND_KIT_RESOLVED_REFERENCE_LIMIT,
    );
  });

  it('routes each asset to its own brand', async () => {
    queryRaw.mockResolvedValueOnce([
      rankedRow({ cloudObjectKey: 'logos/logo-1', id: 'logo-1' }),
      rankedRow({
        cloudObjectKey: 'logos/logo-2',
        id: 'logo-2',
        parentBrandId: 'brand-2',
      }),
      rankedRow({
        category: 'REFERENCE',
        cloudObjectKey: 'references/ref-1',
        id: 'ref-1',
        parentBrandId: 'brand-2',
        referenceCategory: 'PRODUCT',
      }),
    ]);

    const resolved = await service.resolveBrandKitAssetsForBrands(
      ['brand-1', 'brand-2'],
      'org-1',
    );

    expect(resolved.get('brand-1')?.logo?.id).toBe('logo-1');
    expect(resolved.get('brand-1')?.references).toEqual([]);
    expect(resolved.get('brand-2')?.logo?.id).toBe('logo-2');
    expect(resolved.get('brand-2')?.references).toEqual([
      expect.objectContaining({
        id: 'ref-1',
        referenceCategory: 'PRODUCT',
      }),
    ]);
  });

  it('keeps every logo variant and platform slot, and picks the defaults', async () => {
    queryRaw.mockResolvedValueOnce([
      rankedRow({ id: 'icon', kitSlot: 'LOGO_ICON' }),
      rankedRow({ id: 'primary', kitSlot: 'LOGO_PRIMARY' }),
      rankedRow({ category: 'BANNER', id: 'x-header', kitSlot: 'X_HEADER' }),
    ]);

    const kit = (
      await service.resolveBrandKitAssetsForBrands(['brand-1'], 'org-1')
    ).get('brand-1');

    expect(kit?.logos?.map((logo) => [logo.id, logo.slot])).toEqual([
      ['primary', 'LOGO_PRIMARY'],
      ['icon', 'LOGO_ICON'],
    ]);
    expect(kit?.logo?.id).toBe('primary');
    expect(kit?.banners?.map((banner) => banner.slot)).toEqual(['X_HEADER']);
    // No master banner: the newest platform banner stands in.
    expect(kit?.banner?.id).toBe('x-header');
  });

  it('uses the newest variant as the logo when there is no primary', async () => {
    // Rows arrive newest first.
    queryRaw.mockResolvedValueOnce([
      rankedRow({ id: 'dark', kitSlot: 'LOGO_DARK' }),
      rankedRow({ id: 'icon', kitSlot: 'LOGO_ICON' }),
    ]);

    const kit = (
      await service.resolveBrandKitAssetsForBrands(['brand-1'], 'org-1')
    ).get('brand-1');

    expect(kit?.logos?.map((logo) => logo.id)).toEqual(['icon', 'dark']);
    expect(kit?.logo?.id).toBe('dark');
  });

  it('ignores rows for a brand that was never requested', async () => {
    queryRaw.mockResolvedValueOnce([
      rankedRow({ id: 'logo-foreign', parentBrandId: 'brand-foreign' }),
      rankedRow({ id: 'logo-1' }),
    ]);

    const resolved = await service.resolveBrandKitAssetsForBrands(
      ['brand-1'],
      'org-1',
    );

    expect(resolved.size).toBe(1);
    expect(resolved.get('brand-1')?.logo?.id).toBe('logo-1');
  });

  it('yields an empty kit for a brand that owns no assets', async () => {
    const resolved = await service.resolveBrandKitAssetsForBrands(
      ['brand-1'],
      'org-1',
    );

    expect(resolved.get('brand-1')).toEqual({ references: [] });
  });

  it('skips the read entirely when there are no brands', async () => {
    const resolved = await service.resolveBrandKitAssetsForBrands([], 'org-1');

    expect(queryRaw).not.toHaveBeenCalled();
    expect(resolved.size).toBe(0);
  });
});

describe('BrandKitAssetsService.resolveBrandLogoUrls', () => {
  let findMany: ReturnType<typeof vi.fn>;
  let service: BrandKitAssetsService;

  beforeEach(() => {
    findMany = vi.fn().mockResolvedValue([]);
    service = new BrandKitAssetsService(
      { asset: { findMany } } as unknown as PrismaService,
      {} as unknown as CacheInvalidationService,
      {} as unknown as FilesClientService,
      { cdnUrl: 'https://cdn.example.com' } as unknown as ConfigService,
    );
  });

  it('reads every brand in a single tenant-scoped query', async () => {
    await service.resolveBrandLogoUrls(
      new Map([
        ['org-1', ['brand-1', 'brand-2']],
        ['org-2', ['brand-3']],
      ]),
    );

    expect(findMany).toHaveBeenCalledTimes(1);
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          category: 'LOGO',
          isDeleted: false,
          OR: [
            {
              parentBrandId: { in: ['brand-1', 'brand-2'] },
              parentOrgId: 'org-1',
            },
            { parentBrandId: { in: ['brand-3'] }, parentOrgId: 'org-2' },
          ],
          parentType: 'BRAND',
        }),
      }),
    );
  });

  it('keys the newest absolute CDN URL by brand id', async () => {
    findMany.mockResolvedValue([
      {
        cloudObjectKey: 'logos/newest',
        id: 'newest',
        parentBrandId: 'brand-1',
      },
      {
        cloudObjectKey: 'logos/older',
        id: 'older',
        parentBrandId: 'brand-1',
      },
      {
        cloudObjectKey: 'logos/asset-b',
        id: 'asset-b',
        parentBrandId: 'brand-2',
      },
    ]);

    const urls = await service.resolveBrandLogoUrls(
      new Map([['org-1', ['brand-1', 'brand-2']]]),
    );

    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({ orderBy: { updatedAt: 'desc' } }),
    );
    expect(urls.get('brand-1')).toBe('https://cdn.example.com/logos/newest');
    expect(urls.get('brand-2')).toBe('https://cdn.example.com/logos/asset-b');
  });

  it('falls back to the canonical key and skips an empty request', async () => {
    findMany.mockResolvedValue([
      { cloudObjectKey: null, id: 'asset-a', parentBrandId: 'brand-1' },
    ]);

    const urls = await service.resolveBrandLogoUrls(
      new Map([['org-1', ['brand-1']]]),
    );
    expect(urls.get('brand-1')).toBe('https://cdn.example.com/logos/asset-a');

    findMany.mockClear();
    const empty = await service.resolveBrandLogoUrls(
      new Map([
        ['org-1', []],
        ['', ['brand-1']],
      ]),
    );
    expect(findMany).not.toHaveBeenCalled();
    expect(empty.size).toBe(0);
  });
});

describe('BrandKitAssetsService.fillPlatformSlotsFromMaster', () => {
  const asset = {
    create: vi.fn(),
    findFirst: vi.fn(),
    update: vi.fn(),
    updateMany: vi.fn(),
  };
  const files = {
    resizeImageFromUrl: vi.fn(),
    uploadToS3: vi.fn(),
  };
  let service: BrandKitAssetsService;

  beforeEach(() => {
    vi.clearAllMocks();
    asset.findFirst.mockResolvedValue({
      cloudObjectKey: 'banners/master',
      id: 'master',
      // Stored as GIF, but the resize returns PNG bytes.
      mimeType: 'image/gif',
    });
    asset.create
      .mockResolvedValueOnce({ id: 'x-header' })
      .mockResolvedValueOnce({ id: 'youtube' });
    files.resizeImageFromUrl.mockResolvedValue(
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    );
    service = new BrandKitAssetsService(
      { asset } as unknown as PrismaService,
      {
        invalidate: vi.fn(),
        invalidateByTags: vi.fn(),
      } as unknown as CacheInvalidationService,
      files as unknown as FilesClientService,
      { cdnUrl: 'https://cdn.example.com' } as unknown as ConfigService,
    );
  });

  it('records the resized bytes as PNG whatever the master is labeled, and reports a failed slot', async () => {
    files.uploadToS3
      .mockResolvedValueOnce({})
      .mockRejectedValueOnce(new Error('s3 down'));

    const results = await service.fillPlatformSlotsFromMaster(
      'brand-1',
      'org-1',
      'user-1',
      [BrandKitSlot.X_HEADER, BrandKitSlot.YOUTUBE_BANNER],
    );

    expect(results).toEqual([
      { assetId: 'x-header', slot: 'X_HEADER', status: 'filled' },
      { error: 's3 down', slot: 'YOUTUBE_BANNER', status: 'failed' },
    ]);
    expect(asset.create.mock.calls[0]?.[0]?.data).toMatchObject({
      kitSlot: 'X_HEADER',
      mimeType: 'image/png',
      origin: ASSET_ORIGIN_GENERATION_PENDING,
    });
    expect(files.uploadToS3.mock.calls[0]?.[2]).toMatchObject({
      contentType: 'image/png',
    });
  });
});
