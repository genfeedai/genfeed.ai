import { createEntityAttributes } from '@genfeedai/helpers';

/**
 * Common paginated stats attributes used by both org and brand stats
 */
export const analyticsPaginatedStatsAttributes = createEntityAttributes([
  'data',
  'pagination',
  'totals',
]);
