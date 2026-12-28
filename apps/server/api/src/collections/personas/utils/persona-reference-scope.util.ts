import type { AuthenticatedUser } from '@api/auth/interfaces/authenticated-user.interface';
import type { PersonaReferenceScope } from '@api/collections/personas/services/persona-references.types';
import { getIsSuperAdmin } from '@api/helpers/utils/auth/auth.util';
import type { Request } from 'express';

/**
 * Who changes a character and where. An MCP or API-key caller names the brand
 * it acts in; the app uses the active one.
 */
export function toPersonaReferenceScope(
  request: Request,
  user: AuthenticatedUser,
  brandId?: string,
): Omit<PersonaReferenceScope, 'personaId'> {
  return {
    actor: {
      apiKeyContext: user,
      isSuperAdmin: getIsSuperAdmin(user, request),
      userId: user.userId ?? user.id,
    },
    brandId: brandId ?? user.brandId,
    organizationId: user.organizationId,
  };
}
