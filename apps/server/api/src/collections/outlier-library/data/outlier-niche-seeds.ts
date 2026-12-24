import { Platform } from '@genfeedai/contracts';
import type {
  OutlierLibraryPlatform,
  OutlierNiche,
  OutlierPostedBy,
} from '@genfeedai/contracts/interfaces';

export interface OutlierNicheSeed {
  handle: string;
  niche: OutlierNiche;
  platform: OutlierLibraryPlatform;
  postedBy: OutlierPostedBy;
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
  {
    handle: 'aisavvy',
    niche: 'ai',
    platform: Platform.TIKTOK,
    postedBy: 'creator',
  },
  {
    handle: 'alliekmiller',
    niche: 'ai',
    platform: Platform.TIKTOK,
    postedBy: 'creator',
  },
  {
    handle: 'tommythings',
    niche: 'ai',
    platform: Platform.TIKTOK,
    postedBy: 'creator',
  },
  {
    handle: 'rileybrown.ai',
    niche: 'ai',
    platform: Platform.TIKTOK,
    postedBy: 'creator',
  },
  {
    handle: 'mattvidpro',
    niche: 'ai',
    platform: Platform.TIKTOK,
    postedBy: 'creator',
  },
  {
    handle: 'therundownai',
    niche: 'ai',
    platform: Platform.INSTAGRAM,
    postedBy: 'brand',
  },
  {
    handle: 'fit_aitana',
    niche: 'ai',
    platform: Platform.INSTAGRAM,
    postedBy: 'creator',
  },
  {
    handle: 'lilmiquela',
    niche: 'ai',
    platform: Platform.INSTAGRAM,
    postedBy: 'creator',
  },
  {
    handle: 'rowancheung',
    niche: 'ai',
    platform: Platform.TWITTER,
    postedBy: 'creator',
  },
  {
    handle: 'fofrai',
    niche: 'ai',
    platform: Platform.TWITTER,
    postedBy: 'creator',
  },
  {
    handle: 'javilopen',
    niche: 'ai',
    platform: Platform.TWITTER,
    postedBy: 'creator',
  },
  {
    handle: 'charaspowerai',
    niche: 'ai',
    platform: Platform.TWITTER,
    postedBy: 'creator',
  },
  {
    handle: 'emollick',
    niche: 'ai',
    platform: Platform.TWITTER,
    postedBy: 'creator',
  },
  // business: founders who build in public and write about it.
  {
    handle: 'levelsio',
    niche: 'business',
    platform: Platform.TWITTER,
    postedBy: 'creator',
  },
  {
    handle: 'thejustinwelsh',
    niche: 'business',
    platform: Platform.TWITTER,
    postedBy: 'creator',
  },
  {
    handle: 'gregisenberg',
    niche: 'business',
    platform: Platform.TWITTER,
    postedBy: 'creator',
  },
  {
    handle: 'sahilbloom',
    niche: 'business',
    platform: Platform.TWITTER,
    postedBy: 'creator',
  },
  // pets: small dogs and Pomeranians (the niche of the Koro brand).
  {
    handle: 'jiffpom',
    niche: 'pets',
    platform: Platform.INSTAGRAM,
    postedBy: 'creator',
  },
  {
    handle: 'bonthepom',
    niche: 'pets',
    platform: Platform.TIKTOK,
    postedBy: 'creator',
  },
  {
    handle: 'lola_thepom',
    niche: 'pets',
    platform: Platform.TIKTOK,
    postedBy: 'creator',
  },
  {
    handle: 'tunameltsmyheart',
    niche: 'pets',
    platform: Platform.INSTAGRAM,
    postedBy: 'creator',
  },
];
