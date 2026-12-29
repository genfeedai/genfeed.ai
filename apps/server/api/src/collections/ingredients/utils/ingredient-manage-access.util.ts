import type { AuthenticatedUser } from '@api/auth/interfaces/authenticated-user.interface';
import {
  canEditAssetTags,
  type TagEditableAsset,
  type TagEditor,
} from '@api/collections/ingredients/utils/ingredient-tag-edit-access.util';
import { resolveApiKeyEffectiveMemberRole } from '@api/helpers/utils/auth/api-key-role.util';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { scopedWhere } from '@api/tenancy/scoped-where';
import { MemberRole } from '@genfeedai/contracts';
import { traced } from '@libs/tracing/traced';

/** A member about to delete, restore, move or re-share assets. */
export interface AssetManager extends TagEditor {
  /** An API key acts below its issuer's admin role unless it holds `admin`. */
  isApiKey?: AuthenticatedUser['isApiKey'];
  scopes?: AuthenticatedUser['scopes'];
}

function isCreator(asset: TagEditableAsset, manager: AssetManager): boolean {
  return Boolean(asset.userId) && manager.userIds.includes(asset.userId ?? '');
}

/** Whether the member runs the organization, as its owner or an admin. */
export const isOrganizationAssetAdmin = traced(
  'isOrganizationAssetAdmin',
  async (
    prisma: Pick<PrismaService, 'member'>,
    organizationId: string,
    manager: AssetManager,
  ): Promise<boolean> => {
    const userIds = manager.userIds.filter((id): id is string => Boolean(id));
    const member = await prisma.member.findFirst({
      select: { role: { select: { key: true } } },
      where: scopedWhere(organizationId, {
        isActive: true,
        role: { is: { isDeleted: false } },
        userId: { in: userIds },
      }),
    });
    if (!member) {
      return false;
    }
    const role = resolveApiKeyEffectiveMemberRole(
      { isApiKey: manager.isApiKey, scopes: manager.scopes },
      member.role.key as MemberRole,
    );
    return role === MemberRole.OWNER || role === MemberRole.ADMIN;
  },
);

/**
 * Which of these assets the member may delete, restore, move or re-share.
 *
 * Teammates see, use and tag what a brand shares; taking it away from the
 * others is for its creator or an organization owner or admin. An admin gains
 * nothing `canEditAssetTags` refuses: a colleague's private asset and another
 * brand's asset stay out of reach. `rows` must already be in the organization.
 */
export const findManageableAssetIds = traced(
  'findManageableAssetIds',
  async (
    prisma: Pick<PrismaService, 'member'>,
    organizationId: string,
    rows: ReadonlyArray<TagEditableAsset & { id: string }>,
    manager: AssetManager,
  ): Promise<Set<string>> => {
    const editable = rows.filter((row) => canEditAssetTags(row, manager));
    const own = editable.filter((row) => isCreator(row, manager));
    const isAdminNeeded = own.length < editable.length;
    const manageable =
      isAdminNeeded &&
      (await isOrganizationAssetAdmin(prisma, organizationId, manager))
        ? editable
        : own;
    return new Set(manageable.map((row) => row.id));
  },
);

/** The signed-in caller as the one managing assets of their current brand. */
export function toAssetManager(
  user: Pick<
    AuthenticatedUser,
    'brandId' | 'id' | 'isApiKey' | 'scopes' | 'userId'
  >,
): AssetManager {
  return {
    brandId: user.brandId,
    isApiKey: user.isApiKey,
    scopes: user.scopes,
    userIds: [user.userId, user.id],
  };
}
