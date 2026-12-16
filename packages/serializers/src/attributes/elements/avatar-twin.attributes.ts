import { createEntityAttributes } from '@genfeedai/helpers';

export const avatarTwinAttributes = createEntityAttributes([
  'name',
  'status',
  'providerConsent',
  'providerGroupId',
  'providerLookId',
  'supportedEngines',
  'previewImageUrl',
  'voiceId',
  'externalPermissionAt',
  'consentLinkExpiresAt',
  'failureCode',
  'failureMessage',
  'readyAt',
]);
