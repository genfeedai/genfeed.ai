import { createEntityAttributes } from '@genfeedai/helpers';

/** Never the link or the key: the app shows only the host. */
export const agentWakeTargetAttributes = createEntityAttributes([
  'host',
  'lastDeliveredAt',
  'lastError',
]);
