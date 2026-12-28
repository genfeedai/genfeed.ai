import { useAccessState } from '@genfeedai/contexts/providers/access-state/access-state.provider';
import { MemberRole } from '@genfeedai/contracts';
import { useOptionalModalOrganizationScope } from '@/components/shell/modal-organization-scope.context';
import { useUserRole } from '@/hooks/auth/use-user-role/use-user-role';

/**
 * Whether the viewer may change organization settings: owners, admins and
 * platform superadmins, the roles the API accepts on the settings PATCH.
 * "All organizations" only lists organizations the viewer manages.
 */
export function useCanManageOrganization(): boolean {
  const role = useUserRole();
  const { isSuperAdmin } = useAccessState();
  const modalScope = useOptionalModalOrganizationScope();

  return (
    Boolean(modalScope?.isAllOrganizations) ||
    isSuperAdmin ||
    role === MemberRole.OWNER ||
    role === MemberRole.ADMIN
  );
}
