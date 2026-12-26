import { Platform } from '@genfeedai/contracts';
import { brandRemixOrganicPlatformValues } from '@genfeedai/contracts/api-types/contracts';
import { isSourcePostVariationPlatform } from '@utils/url/desktop-loop-url.util';

/**
 * Platforms that open the Discovery remix brief (brand remix run).
 * Posts still persist `twitter`; remix's own vocabulary is `x`.
 */
const PREFILLED_REMIX_PLATFORMS = new Set<string>([
  ...brandRemixOrganicPlatformValues,
  Platform.TWITTER,
]);

export interface RemixAvailability {
  /** True when the item can open the prefilled Discovery remix surface. */
  opensPrefilledRemix: boolean;
  /** True when the item opens Studio generate (no Discovery remix surface). */
  opensRemixPage: boolean;
  /** True when neither remix path is reachable for this item. */
  isRemixUnavailable: boolean;
}

// Desk adapters and row actions share the same platform and reference rules.
export function getTrendRemixAvailability(
  platform: string,
  hasDurableSourceReference: boolean,
  hasRemixSurface: boolean,
): RemixAvailability {
  const isPrefilledRemixPlatform = PREFILLED_REMIX_PLATFORMS.has(platform);
  const opensPrefilledRemix =
    isPrefilledRemixPlatform && hasDurableSourceReference && hasRemixSurface;
  const opensRemixPage =
    hasDurableSourceReference &&
    isSourcePostVariationPlatform(platform) &&
    !opensPrefilledRemix;
  const isRemixUnavailable =
    isPrefilledRemixPlatform &&
    hasDurableSourceReference &&
    !hasRemixSurface &&
    !opensRemixPage;

  return { isRemixUnavailable, opensPrefilledRemix, opensRemixPage };
}

/**
 * Following source-posts always carry a durable id. Discovery remix is the
 * first-class path when the platform is in {@link PREFILLED_REMIX_PLATFORMS}.
 */
export function getSourcePostRemixAvailability(
  platform: string,
  hasRemixSurface: boolean,
): { opensPrefilledRemix: boolean } {
  return {
    opensPrefilledRemix:
      PREFILLED_REMIX_PLATFORMS.has(platform) && hasRemixSurface,
  };
}
