import { ContentIntelligencePlatform } from '@genfeedai/contracts';
import {
  type BrandRemixDraft,
  BrandRemixOrganicPlatform,
} from '@genfeedai/contracts/api-types/contracts/brand-remix-run.contract';

/** The platform a copy remix is written for, quoted and run alike. */
export function toContentIntelligencePlatform(
  platform: BrandRemixDraft['target']['platform'],
): ContentIntelligencePlatform {
  if (platform === BrandRemixOrganicPlatform.LINKEDIN) {
    return ContentIntelligencePlatform.LINKEDIN;
  }
  if (platform === BrandRemixOrganicPlatform.THREADS) {
    return ContentIntelligencePlatform.THREADS;
  }
  if (platform === BrandRemixOrganicPlatform.TIKTOK) {
    return ContentIntelligencePlatform.TIKTOK;
  }
  if (platform === BrandRemixOrganicPlatform.X) {
    return ContentIntelligencePlatform.TWITTER;
  }
  return ContentIntelligencePlatform.INSTAGRAM;
}
