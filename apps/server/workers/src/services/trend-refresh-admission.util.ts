import type { OrganizationModuleAccessService } from '@api/common/organization-modules/organization-module-access.service';
import { HttpException, HttpStatus } from '@nestjs/common';
import { readModuleAccessDenial } from '@workers/processors/api/collections/workflows/services/module-access-denial.util';

/**
 * The organizations whose scoped trend refresh the workflow runner refuses: no
 * paid Discovery (403), or Discovery switched off on the platform (404). The
 * refusal comes before any fetch, so it leaves no refresh receipt. Access that
 * could not be verified (503) is not a refusal: that organization stays
 * scheduled and monitored, so a billing read failure cannot hide an outage.
 */
export async function findOrganizationsRefusedTrendRefresh(
  moduleAccess: Pick<OrganizationModuleAccessService, 'assertAccess'>,
  organizationIds: Iterable<string>,
): Promise<Set<string>> {
  const refused = new Set<string>();
  for (const organizationId of new Set(organizationIds)) {
    try {
      await moduleAccess.assertAccess(organizationId, 'discovery');
    } catch (error: unknown) {
      if (!(error instanceof HttpException)) throw error;
      const isSwitchedOff = error.getStatus() === HttpStatus.NOT_FOUND;
      if (isSwitchedOff || readModuleAccessDenial(error)) {
        refused.add(organizationId);
      }
    }
  }
  return refused;
}
