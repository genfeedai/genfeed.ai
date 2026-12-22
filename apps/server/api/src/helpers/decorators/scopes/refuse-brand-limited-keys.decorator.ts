import { API_KEY_BRAND_LIMIT_REFUSED_KEY } from '@api/helpers/guards/api-key/api-key.guard';
import { SetMetadata } from '@nestjs/common';

/**
 * Closes a route or controller to API keys limited to some brands (#9130):
 * what it returns belongs to the whole organization and no brand filter can
 * narrow it. Members and unrestricted keys are not affected.
 */
export const RefuseBrandLimitedKeys = () =>
  SetMetadata(API_KEY_BRAND_LIMIT_REFUSED_KEY, true);
