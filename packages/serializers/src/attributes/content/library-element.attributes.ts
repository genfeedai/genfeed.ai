import { createEntityAttributes } from '@genfeedai/helpers';

export const libraryElementAttributes = createEntityAttributes([
  'user',
  'organization',
  'brand',
  'type',
  // CHARACTER or an element type: the References list merges both.
  'kind',
  'label',
  'handle',
  'description',
  // Every live reference file, cover first.
  'coverIngredientId',
  'referenceIngredientIds',
  'availabilityMode',
  'availableBrandCount',
  'availableBrandIds',
  'isShared',
  // Characters granted by another organization (#6037).
  'isGranted',
  'grantedByOrganizationName',
  'owningBrandId',
  'owningBrandName',
]);
