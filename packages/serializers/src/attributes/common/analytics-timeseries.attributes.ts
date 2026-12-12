import { Platform } from '@genfeedai/contracts';
import { createEntityAttributes } from '@genfeedai/helpers';

export const analyticsTimeSeriesAttributes = createEntityAttributes([
  'date',
  'views',
  'likes',
  'comments',
  'shares',
  'saves',
  'engagementRate',
  'totalEngagement',
]);

export const analyticsTimeSeriesWithPlatformsAttributes =
  createEntityAttributes(['date', ...Object.values(Platform)]);
