import { createEntityAttributes } from '@genfeedai/helpers';

export const apiKeyFullAttributes = createEntityAttributes([
  'user',
  'organization',
  'defaultBrand',

  'key',
  'keyLastFour',
  'label',
  'description',
  'scopes',
  'lastUsedAt',
  'lastUsedIp',
  'expiresAt',
  'isRevoked',
  'revokedAt',
  'usageCount',
  'rateLimit',
  'allowedIps',
  'metadata',
]);

export const apiKeyAttributes = createEntityAttributes(
  apiKeyFullAttributes.filter((attr: string) => attr !== 'key'),
);
