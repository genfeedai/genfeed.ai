import { createEntityAttributes } from '@genfeedai/helpers';

export const eventOrdersReportAttributes = createEntityAttributes([
  'generatedAt',
  'orders',
  'pagination',
]);
