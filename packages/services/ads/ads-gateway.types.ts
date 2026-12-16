import type { AdsPlatform } from '@genfeedai/contracts/interfaces';

/** One ad account, and the connection used to reach it. */
export interface AdsAccountScope {
  platform: AdsPlatform;
  credentialId: string;
  adAccountId: string;
}
