import { createEntityAttributes } from '@genfeedai/helpers';

export const turboRunAttributes = createEntityAttributes([
  'organization',
  'brand',
  'brandId',
  'status',
  'totalCount',
  'completedCount',
  'failedCount',
  'contentMix',
  'platforms',
  'topics',
  'dateRangeStart',
  'dateRangeEnd',
  'style',
  'items',
  'source',
  'agentStrategy',
  'completedAt',
]);
