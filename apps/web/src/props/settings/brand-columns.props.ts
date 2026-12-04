import type { IBrandWithStats } from '@genfeedai/contracts/interfaces';

export type BrandColumnLabel =
  | 'brand'
  | 'engagement'
  | 'engagementRate'
  | 'none'
  | 'platforms'
  | 'posts'
  | 'views';

export interface BuildBrandColumnsOptions {
  /** Last-period analytics by brand id; a brand it lacks shows "-". */
  statsByBrandId: ReadonlyMap<string, IBrandWithStats>;
  translateText: (key: BrandColumnLabel) => string;
}
