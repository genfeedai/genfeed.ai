import { toBrandKitSlot } from '@api/collections/assets/utils/brand-kit-slot.util';
import {
  ASSET_UPLOAD_TYPE_BY_ROLE,
  BRAND_KIT_ROLE_BY_PRISMA_CATEGORY,
} from '@api/collections/brands/constants/brand-kit-assets.constant';
import {
  BrandKitSlot,
  type ReferenceImageCategory,
} from '@genfeedai/contracts';
import {
  BRAND_KIT_LOGO_SLOTS,
  BRAND_KIT_PLATFORM_SLOTS,
} from '@genfeedai/contracts/constants';
import type {
  BrandKitAssetRole,
  IBrandKitResolvedAsset,
  IBrandKitResolvedAssets,
} from '@genfeedai/contracts/interfaces';
import type { Prisma } from '@genfeedai/prisma';

const TRAILING_SLASHES_PATTERN = /\/+$/;
const LEADING_SLASHES_PATTERN = /^\/+/;

/**
 * The columns the resolver reads, kept as a Prisma select so the row type stays
 * tied to the schema even though the batched read goes through `$queryRaw`.
 */
const BRAND_KIT_ASSET_SELECT = {
  category: true,
  cloudObjectKey: true,
  displayName: true,
  id: true,
  kitSlot: true,
  mimeType: true,
  originalFormat: true,
  parentBrandId: true,
  referenceCategory: true,
} satisfies Prisma.AssetSelect;

/** Display order of logo variants and platform slots; also the pick order. */
const BRAND_KIT_SLOT_ORDER = new Map<string, number>(
  [...BRAND_KIT_LOGO_SLOTS, ...BRAND_KIT_PLATFORM_SLOTS].map((spec, index) => [
    spec.slot,
    index,
  ]),
);

function compareBrandKitSlots(
  left: IBrandKitResolvedAsset,
  right: IBrandKitResolvedAsset,
): number {
  return (
    (BRAND_KIT_SLOT_ORDER.get(left.slot ?? '') ?? Number.MAX_SAFE_INTEGER) -
    (BRAND_KIT_SLOT_ORDER.get(right.slot ?? '') ?? Number.MAX_SAFE_INTEGER)
  );
}
/**
 * Sort a kit's logos and banners into slot order and pick the primary logo and
 * master banner. Rows arrive newest first, so the fallback is the newest asset,
 * matching the logo the leaderboards resolve.
 */
function orderBrandKitSlots(kit: IBrandKitResolvedAssets): void {
  const newestLogo = kit.logos?.[0];
  const newestBanner = kit.banners?.[0];
  kit.logos?.sort(compareBrandKitSlots);
  kit.banners?.sort(compareBrandKitSlots);
  kit.logo =
    kit.logos?.find((asset) => asset.slot === BrandKitSlot.LOGO_PRIMARY) ??
    newestLogo;
  kit.banner =
    kit.banners?.find((asset) => asset.slot === BrandKitSlot.BANNER_MASTER) ??
    newestBanner;
  if (!kit.logo) delete kit.logo;
  if (!kit.banner) delete kit.banner;
}
type BrandKitAssetRecord = Prisma.AssetGetPayload<{
  select: typeof BRAND_KIT_ASSET_SELECT;
}>;
/** The raw ranking query returns category, slot and reference values as text. */
type BrandKitAssetFields = Omit<
  BrandKitAssetRecord,
  'category' | 'kitSlot' | 'referenceCategory'
> & {
  kitSlot: string | null;
  referenceCategory: ReferenceImageCategory | null;
};
export type BrandKitAssetRankedRow = BrandKitAssetFields & {
  category: string;
};

export function populateBrandKitAssets(
  resolved: Map<string, IBrandKitResolvedAssets>,
  rows: readonly BrandKitAssetRankedRow[],
  cdnUrl: string,
): void {
  for (const row of rows) {
    const kit = row.parentBrandId ? resolved.get(row.parentBrandId) : undefined;
    const role = BRAND_KIT_ROLE_BY_PRISMA_CATEGORY.get(row.category);

    if (!kit || !role) {
      continue;
    }

    const asset = toResolvedBrandKitAsset(row, role, cdnUrl);
    if (role === 'reference') {
      kit.references.push(asset);
    } else if (role === 'logo') {
      kit.logos = [...(kit.logos ?? []), asset];
    } else {
      kit.banners = [...(kit.banners ?? []), asset];
    }
  }

  for (const kit of resolved.values()) {
    orderBrandKitSlots(kit);
  }
}

/** Older kit rows without an object key use the original role folder and asset id. */
export function buildBrandAssetCdnUrl(
  cdnUrl: string,
  assetId: string,
  role: BrandKitAssetRole,
  cloudObjectKey?: string | null,
): string {
  const objectKey =
    cloudObjectKey?.trim() || `${ASSET_UPLOAD_TYPE_BY_ROLE[role]}/${assetId}`;
  const cdnBase = cdnUrl.replace(TRAILING_SLASHES_PATTERN, '');

  return `${cdnBase}/${objectKey.replace(LEADING_SLASHES_PATTERN, '')}`;
}

function toResolvedBrandKitAsset(
  asset: BrandKitAssetFields,
  role: BrandKitAssetRole,
  cdnUrl: string,
): IBrandKitResolvedAsset {
  return {
    id: asset.id,
    label: asset.displayName ?? undefined,
    mimeType: asset.mimeType ?? undefined,
    ...(asset.originalFormat ? { originalFormat: asset.originalFormat } : {}),
    referenceCategory: asset.referenceCategory ?? undefined,
    role,
    ...(role === 'reference' ? {} : { slot: toBrandKitSlot(asset.kitSlot) }),
    url: buildBrandAssetCdnUrl(cdnUrl, asset.id, role, asset.cloudObjectKey),
  };
}
