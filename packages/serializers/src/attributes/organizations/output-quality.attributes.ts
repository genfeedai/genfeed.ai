import { createEntityAttributes } from '@genfeedai/helpers';

export const outputQualityAttributes = createEntityAttributes([
  'credits',
  'failureReasons',
  'generatedAt',
  'media',
  'since',
  'text',
  'windowDays',
]);
