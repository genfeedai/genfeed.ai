import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { API_KEY_PARTNER_REFUSED_KEY } from '@api/helpers/guards/api-key/api-key.guard';
import { API_KEY_LIBRARY_READ_SCOPES } from '@api/helpers/utils/auth/api-key-route-scope-sets.util';
import { applyDecorators, SetMetadata } from '@nestjs/common';

/**
 * API-key scopes for reading Library assets. These routes span every asset
 * category, so they stay closed to partner keys (#9200), which read images
 * through `/images`: naming a scope here must not open them.
 */
export const LibraryReadScopes = () =>
  applyDecorators(
    RequiredScopes(...API_KEY_LIBRARY_READ_SCOPES),
    SetMetadata(API_KEY_PARTNER_REFUSED_KEY, true),
  );
