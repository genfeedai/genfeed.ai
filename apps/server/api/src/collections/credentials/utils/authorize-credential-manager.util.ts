import { assertPlatformAvailable } from '@api/action-origin/youtube-app-only.policy';
import type { AuthenticatedUser } from '@api/auth/interfaces/authenticated-user.interface';
import { verifyBrandAccess } from '@api/collections/brands/controllers/brand-access.helpers';
import type { BrandsService } from '@api/collections/brands/services/brands.service';
import type { CredentialDocument } from '@api/collections/credentials/schemas/credential.schema';
import type { CredentialsService } from '@api/collections/credentials/services/credentials.service';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import type {
  RolesGuard,
  RolesGuardRequest,
} from '@api/helpers/guards/roles/roles.guard';
import { assertOwnerOrAdminWithSettingsGrant } from '@api/helpers/utils/auth/api-key-settings-grant.util';
import { ApiKeyScope } from '@genfeedai/contracts';
import { traced } from '@libs/tracing/traced';

interface CredentialManagerDependencies {
  brandsService: BrandsService;
  credentialsService: CredentialsService;
  roles: RolesGuard;
}

/**
 * The connected account, only for a caller who may manage it: an owner or
 * admin who can see the account's brand. Every route that disconnects, edits,
 * refreshes or tags a connected account goes through here. The role check
 * reads the live membership, before anything is read or changed.
 */
export const authorizeCredentialManager = traced(
  'authorizeCredentialManager',
  async <K extends keyof CredentialDocument & string>(
    { brandsService, credentialsService, roles }: CredentialManagerDependencies,
    request: RolesGuardRequest,
    user: AuthenticatedUser,
    credentialId: string,
    select: Record<K | 'brandId' | 'platform', true>,
  ) => {
    await assertOwnerOrAdminWithSettingsGrant(
      roles,
      request,
      ApiKeyScope.BRAND_SETTINGS_WRITE,
    );
    const credential = await credentialsService.findOneSelect(
      { id: credentialId, organizationId: user.organizationId },
      select,
    );
    if (!credential) throw new NotFoundException('Credential', credentialId);
    assertPlatformAvailable(credential.platform);
    // A connection limited to some brands never reaches an account of another
    // brand, and never one that belongs to no brand.
    if (credential.brandId) {
      await verifyBrandAccess(brandsService, credential.brandId, user);
    } else if (user.allowedBrandIds?.length) {
      throw new NotFoundException('Credential', credentialId);
    }
    return credential;
  },
);
