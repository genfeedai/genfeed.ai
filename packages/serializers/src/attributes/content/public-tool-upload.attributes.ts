import { createEntityAttributes } from '@genfeedai/helpers';

export const publicToolUploadAttributes = createEntityAttributes([
  'expiresIn',
  'uploadToken',
  'uploadUrl',
]);
