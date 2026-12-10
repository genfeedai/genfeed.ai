import type { RequestWithContext } from '@api/common/middleware/request-context.middleware';
import type { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { getIsSuperAdmin } from '@api/helpers/utils/auth/auth.util';
import { runWithTenantContext } from '@libs/prisma/tenant-context';
import { traced } from '@libs/tracing/traced';
import { ForbiddenException } from '@nestjs/common';

type SettingsOrganizationScopeInput = {
  request: RequestWithContext;
  organizationId: string;
  roles: Pick<RolesGuard, 'assertRoles'>;
  requiredRoles?: Parameters<RolesGuard['assertRoles']>[1];
};

/** Non-settings routes remain bound to the active organization. */
export function resolveOrganizationId(
  request: RequestWithContext,
  organizationId: string,
): string {
  if (getIsSuperAdmin(request.user, request)) return organizationId;
  const activeOrganizationId =
    request.context?.organizationId || request.user?.organizationId;
  if (activeOrganizationId && activeOrganizationId !== organizationId) {
    throw new ForbiddenException(
      'Organization does not match the active organization',
    );
  }
  return organizationId;
}

/** Signed-in members may target settings in another organization after a live role check. */
export const resolveSettingsOrganizationId = traced(
  'resolveSettingsOrganizationId',
  async ({
    request,
    organizationId,
    roles,
    requiredRoles,
  }: SettingsOrganizationScopeInput): Promise<string> => {
    if (getIsSuperAdmin(request.user, request)) return organizationId;
    const activeOrganizationId =
      request.context?.organizationId || request.user?.organizationId;
    if (!activeOrganizationId || activeOrganizationId === organizationId) {
      return organizationId;
    }
    if (!request.user || request.user.isApiKey) {
      throw new ForbiddenException(
        'Organization does not match the active organization',
      );
    }
    await roles.assertRoles(request, requiredRoles, false, {
      allowTargetOrganizationMembership: true,
      targetOrganizationId: organizationId,
    });
    return organizationId;
  },
);

export function runForOrganization<T>(
  organizationId: string,
  work: (resolvedOrganizationId: string) => Promise<T>,
): Promise<T> {
  return runWithTenantContext(
    { organizationId },
    async () => await work(organizationId),
  );
}
