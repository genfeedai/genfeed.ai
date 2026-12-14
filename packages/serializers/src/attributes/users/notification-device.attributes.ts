import { createEntityAttributes } from '@genfeedai/helpers';

export const notificationDeviceAttributes = createEntityAttributes([
  'userId',
  'organizationId',
  'platform',
  'token',
  'lastSeenAt',
]);
