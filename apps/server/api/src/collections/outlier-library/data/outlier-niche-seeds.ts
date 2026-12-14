import { Platform } from '@genfeedai/contracts';
import type {
  OutlierLibraryPlatform,
  OutlierNiche,
} from '@genfeedai/contracts/interfaces';

export interface OutlierNicheSeed {
  handle: string;
  niche: OutlierNiche;
  platform: OutlierLibraryPlatform;
}

/**
 * Hand list of creators per niche (#11642). Public creators only, one entry
 * per creator; the weekly read tracks them next to the creators the trends
 * refresh finds. Add an entry as a reviewed commit. Each TikTok
 * and Instagram handle was opened on the platform on 2026-12-07 and had posted
 * in the previous 45 days. The X handles come from published 2026 lists of
 * creators to follow, taken on 2026-12-14 and not opened; one that cannot be
 * read leaves the list after two missed reads.
 */
export const OUTLIER_NICHE_SEEDS: readonly OutlierNicheSeed[] = [
  // ai: tools, news and AI influencers (the niche of Genfeed's own brands).
  { handle: 'aisavvy', niche: 'ai', platform: Platform.TIKTOK },
  { handle: 'alliekmiller', niche: 'ai', platform: Platform.TIKTOK },
  { handle: 'tommythings', niche: 'ai', platform: Platform.TIKTOK },
  { handle: 'rileybrown.ai', niche: 'ai', platform: Platform.TIKTOK },
  { handle: 'mattvidpro', niche: 'ai', platform: Platform.TIKTOK },
  { handle: 'therundownai', niche: 'ai', platform: Platform.INSTAGRAM },
  { handle: 'fit_aitana', niche: 'ai', platform: Platform.INSTAGRAM },
  { handle: 'lilmiquela', niche: 'ai', platform: Platform.INSTAGRAM },
  { handle: 'rowancheung', niche: 'ai', platform: Platform.TWITTER },
  { handle: 'fofrai', niche: 'ai', platform: Platform.TWITTER },
  { handle: 'javilopen', niche: 'ai', platform: Platform.TWITTER },
  { handle: 'charaspowerai', niche: 'ai', platform: Platform.TWITTER },
  { handle: 'emollick', niche: 'ai', platform: Platform.TWITTER },
  // business: founders who build in public and write about it.
  { handle: 'levelsio', niche: 'business', platform: Platform.TWITTER },
  { handle: 'thejustinwelsh', niche: 'business', platform: Platform.TWITTER },
  { handle: 'gregisenberg', niche: 'business', platform: Platform.TWITTER },
  { handle: 'sahilbloom', niche: 'business', platform: Platform.TWITTER },
  // pets: small dogs and Pomeranians (the niche of the Koro brand).
  { handle: 'jiffpom', niche: 'pets', platform: Platform.INSTAGRAM },
  { handle: 'bonthepom', niche: 'pets', platform: Platform.TIKTOK },
  { handle: 'lola_thepom', niche: 'pets', platform: Platform.TIKTOK },
  { handle: 'tunameltsmyheart', niche: 'pets', platform: Platform.INSTAGRAM },
];
