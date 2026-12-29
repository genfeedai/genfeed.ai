'use client';

import { useOptionalUser } from '@genfeedai/contexts/user/user-context/user-context';
import { MemberRole } from '@genfeedai/contracts';
import type { IIngredient } from '@genfeedai/contracts/interfaces';

/**
 * Whether the signed-in member may delete this asset, move it or change who can
 * see it: its creator, or an organization owner or admin. The API applies the
 * same rule; this keeps a teammate from clicking into a refusal. While the role
 * or the creator is unknown the control stays, and the API decides.
 */
export function useCanManageAsset(
  asset: Pick<IIngredient, 'userId'> | null | undefined,
): boolean {
  const user = useOptionalUser();
  const role = user?.memberRole;

  return (
    role === undefined ||
    role === MemberRole.OWNER ||
    role === MemberRole.ADMIN ||
    !asset?.userId ||
    asset.userId === user?.currentUser?.id
  );
}
