import type { AuthenticatedUser } from '@api/auth/interfaces/authenticated-user.interface';
import type { PersonaReferenceScope } from '@api/collections/personas/services/persona-references.types';
import { resolveTenantReadScope } from '@api/helpers/interceptors/tenant-context/tenant-read-scope.context';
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

/** The same for a read: a platform admin looks at the organization they opened. */
export function toPersonaReferenceReadScope(
  request: Request,
  user: AuthenticatedUser,
  brandId?: string,
): Omit<PersonaReferenceScope, 'personaId'> {
  const { brandId: openBrandId, organizationId } = resolveTenantReadScope(user);
  return {
    ...toPersonaReferenceScope(request, user),
    brandId: brandId ?? openBrandId,
    organizationId,
  };
}
