import type { Platform } from '@genfeedai/contracts';
import type { OutlierPerformanceResponse } from '@genfeedai/contracts/interfaces';

export interface AnalyticsOutliersProps {
  brandId?: string;
  platform?: string;
  tier?: 'outlier' | 'breakout';
}

export interface OutlierBaselinePanelProps {
  /** Detail page of the underlying post; omitted for posts we do not own. */
  openHref?: string;
  post: OutlierPerformanceResponse;
}

/** A post to repurpose: a Genfeed post, or an import from the brand's own account. */
export interface OutlierRepurposeTarget {
  /** Brand an import is saved under; a Genfeed post needs none. */
  brandId?: string | null;
  /** Channel the picker preselects, as a breakout notice suggests. */
  initialPlatform?: Platform;
  label?: string | null;
  platform?: string | null;
  postId?: string | null;
  sourcePostId?: string | null;
}

export interface OutlierRepurposeLinkProps {
  /** Brand an import from the link is saved under. */
  brandId?: string;
}
