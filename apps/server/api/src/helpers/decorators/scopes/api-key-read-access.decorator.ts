import { API_KEY_ROUTE_ACCESS_KEY } from '@api/helpers/guards/api-key/api-key.guard';
import type { ApiKeyRouteAccess } from '@api/helpers/utils/auth/api-key-baseline-scope.util';
import { SetMetadata } from '@nestjs/common';

const READ_ACCESS: ApiKeyRouteAccess = 'read';

/**
 * Opens a route that changes no tenant data (a read, a query, a validation, a
 * session switch, or a dispatcher that enforces its own per-action checks) to
 * every API key that can read. A route that declares neither this nor
 * `@RequiredScopes()` refuses API keys. See `hasApiKeyBaselineAccess`.
 */
export const ApiKeyReadAccess = () =>
  SetMetadata(API_KEY_ROUTE_ACCESS_KEY, READ_ACCESS);
