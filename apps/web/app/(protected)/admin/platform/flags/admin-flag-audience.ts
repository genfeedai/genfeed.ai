import type { IOrganizationAppsReport } from '@genfeedai/contracts/interfaces';
import type {
  AdminFlagAudience,
  AdminFlagAudienceOrganization,
  AdminFlagRow,
} from '@/features/admin/props/admin-flags.props';
import { releaseItemIdOf } from './admin-flag-rows';

/**
 * The organizations that see a row before it is released to everyone: those
 * with release preview turned on, and those with this one item opened for them.
 */
export function buildAdminFlagAudience(
  report: IOrganizationAppsReport,
  row: AdminFlagRow,
): AdminFlagAudience {
  const itemId = releaseItemIdOf(row);

  return {
    organizationCount: report.pagination.total ?? report.organizations.length,
    previewOrganizations: report.organizations.flatMap(
      (organization): AdminFlagAudienceOrganization[] => {
        if (organization.isReleasePreviewEnabled) {
          return [
            {
              id: organization.id,
              label: organization.label,
              reason: 'preview',
            },
          ];
        }
        if (itemId !== null && organization.releasedItemIds.includes(itemId)) {
          return [
            {
              id: organization.id,
              label: organization.label,
              reason: 'opened',
            },
          ];
        }
        return [];
      },
    ),
  };
}
