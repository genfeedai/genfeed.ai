import { createEntityAttributes } from '@genfeedai/helpers';

export const activityAttributes = createEntityAttributes([
  'userId',
  'organizationId',
  'organizationLabel',
  'brandLabel',
  'userLabel',
  'chargeOutputState',
  'preview',
  'postGroup',
  'brandId',
  'entityModel',
  'entityId',
  'ingredient',
  'key',
  'value',
  'source',
  'origin',
  'actorUserId',
  'apiKeyId',
  'isRead',
  'totalRequested',
  'totalUpdated',
  'totalFailed',
]);

export const activityBulkPatchAttributes = createEntityAttributes([
  'ids',
  'isRead',
  'isDeleted',
]);
