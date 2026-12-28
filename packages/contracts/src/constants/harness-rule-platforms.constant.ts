import { Platform } from '../enums';

/** The platforms a content rule can be limited to, in the order they are shown. */
export const HARNESS_RULE_PLATFORMS = [
  Platform.TWITTER,
  Platform.LINKEDIN,
  Platform.INSTAGRAM,
  Platform.TIKTOK,
  Platform.YOUTUBE,
  Platform.FACEBOOK,
  Platform.THREADS,
] as const;
