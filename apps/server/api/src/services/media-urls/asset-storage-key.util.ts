import { type Asset, AssetCategory, AssetParent } from '@genfeedai/prisma';

const HTTP_PROTOCOL_PREFIX_PATTERN = /^https?:\/\//i;

export const BRAND_IDENTITY_FOLDERS: Partial<Record<AssetCategory, string>> = {
  [AssetCategory.BANNER]: 'banners',
  [AssetCategory.LOGO]: 'logos',
};
export const BRAND_IDENTITY_CATEGORIES = Object.keys(
  BRAND_IDENTITY_FOLDERS,
) as AssetCategory[];

/** The stored key of an asset row, or null when it names no trusted object. */
export function resolveAssetStorageKey(
  asset: Pick<Asset, 'category' | 'cloudObjectKey' | 'id' | 'parentType'>,
): string | null {
  const folder =
    asset.parentType === AssetParent.BRAND
      ? BRAND_IDENTITY_FOLDERS[asset.category]
      : undefined;
  return trustedAssetKey(
    asset.cloudObjectKey || (folder ? `${folder}/${asset.id}` : null),
  );
}

export function trustedAssetKey(key: string | null): string | null {
  if (
    !key ||
    HTTP_PROTOCOL_PREFIX_PATTERN.test(key) ||
    key.startsWith('/') ||
    key.includes('\\') ||
    key.split('/').some((seg) => !seg || seg === '.' || seg === '..')
  )
    return null;
  return key;
}
