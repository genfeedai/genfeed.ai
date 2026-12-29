import { API_KEY_PARTNER_REFUSED_KEY } from '@api/helpers/guards/api-key/api-key.guard';
import { SetMetadata } from '@nestjs/common';

/**
 * Closes a route to partner keys (#9200), whatever scopes they hold. Use it
 * where the scope a route names is one a partner key can carry.
 */
export const RefusePartnerKeys = () =>
  SetMetadata(API_KEY_PARTNER_REFUSED_KEY, true);
