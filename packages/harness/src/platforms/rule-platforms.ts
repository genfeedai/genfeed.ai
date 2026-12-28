import { isInstagramPlatform } from './instagram';
import { matchesPlatform } from './platform-match';
import { isXPlatform } from './x-algorithm';
import { isYouTubePlatform } from './youtube';

/** Platforms that content names in more ways than their own id. */
const PLATFORM_MATCHERS: Record<
  string,
  (platform: string | null | undefined) => boolean
> = {
  instagram: isInstagramPlatform,
  twitter: isXPlatform,
  youtube: isYouTubePlatform,
};

/**
 * True when content for `platform` falls under a rule limited to
 * `rulePlatforms`. Content without a platform falls under none.
 */
export function isRuleForPlatform(
  rulePlatforms: readonly string[],
  platform: string | null | undefined,
): boolean {
  return rulePlatforms.some(
    (rulePlatform) =>
      PLATFORM_MATCHERS[rulePlatform]?.(platform) ??
      matchesPlatform(platform, [rulePlatform]),
  );
}
