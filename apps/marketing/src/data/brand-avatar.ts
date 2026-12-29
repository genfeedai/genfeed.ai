import { creatorAvatarPath } from '@genfeedai/contracts/constants';
import type { Brand } from '@models/organization/brand.model';

/** Wide enough for the largest avatar (128 px) on a 2x screen. */
export const BRAND_AVATAR_WIDTH = 256;

/**
 * The permanent address of a public brand's logo as a small WebP. The stored
 * logo can be a 700 KB picture for a 32 px avatar. The address names the logo,
 * so a new one is a new address.
 */
export function brandAvatarSrc(
  brand: Pick<Brand, 'logo' | 'logoUrl' | 'slug'> | null | undefined,
): string | undefined {
  return brand?.logoUrl && brand.logo
    ? creatorAvatarPath(brand.slug, brand.logo.id)
    : undefined;
}
