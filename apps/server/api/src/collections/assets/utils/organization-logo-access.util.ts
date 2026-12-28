import type { AuthenticatedUser } from '@api/auth/interfaces/authenticated-user.interface';
import type { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { SETTINGS_WRITE_ROLES } from '@api/helpers/utils/auth/api-key-settings-grant.util';
import { AssetCategory, AssetParent } from '@genfeedai/contracts';
import { traced } from '@libs/tracing/traced';
import type { Request } from 'express';

interface AssetPlacement {
  category?: string | null;
  parentType?: string | null;
}

/**
 * The organization logo is managed by owners and admins, the same people who
 * may generate one. Pass every placement a write touches, before and after it.
 * Any other asset, a brand logo included, keeps its own rule.
 */
export const assertCanManageOrganizationLogo = traced(
  'assertCanManageOrganizationLogo',
  async (
    roles: Pick<RolesGuard, 'assertRoles'>,
    request: Request,
    user: AuthenticatedUser,
    ...placements: AssetPlacement[]
  ): Promise<void> => {
    const isOrganizationLogo = placements.some(
      ({ category, parentType }) =>
        category === AssetCategory.LOGO &&
        parentType === AssetParent.ORGANIZATION,
    );
    if (isOrganizationLogo) {
      await roles.assertRoles(
        Object.assign(request, { user }),
        SETTINGS_WRITE_ROLES,
      );
    }
  },
);
