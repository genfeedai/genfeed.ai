import { MemberRole } from '@genfeedai/contracts';
import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useCanManageOrganization } from './use-can-manage-organization';

const viewer = vi.hoisted(() => ({
  isAllOrganizations: false,
  isSuperAdmin: false,
  role: undefined as string | null | undefined,
}));

vi.mock(
  '@genfeedai/contexts/providers/access-state/access-state.provider',
  () => ({ useAccessState: () => ({ isSuperAdmin: viewer.isSuperAdmin }) }),
);
vi.mock('@/components/shell/modal-organization-scope.context', () => ({
  useOptionalModalOrganizationScope: () => ({
    isAllOrganizations: viewer.isAllOrganizations,
  }),
}));
vi.mock('@/hooks/auth/use-user-role/use-user-role', () => ({
  useUserRole: () => viewer.role,
}));

const canManage = () =>
  renderHook(() => useCanManageOrganization()).result.current;

describe('useCanManageOrganization', () => {
  beforeEach(() => {
    viewer.isAllOrganizations = false;
    viewer.isSuperAdmin = false;
    viewer.role = undefined;
  });

  it.each([MemberRole.OWNER, MemberRole.ADMIN])('allows an %s', (role) => {
    viewer.role = role;
    expect(canManage()).toBe(true);
  });

  it.each([
    MemberRole.CREATOR,
    MemberRole.USER,
    MemberRole.ANALYTICS,
    MemberRole.SUPPORT,
    null,
    undefined,
  ])('refuses %s', (role) => {
    viewer.role = role;
    expect(canManage()).toBe(false);
  });

  it('allows a platform superadmin whatever their role here', () => {
    viewer.role = MemberRole.CREATOR;
    viewer.isSuperAdmin = true;
    expect(canManage()).toBe(true);
  });

  it('allows the view of all organizations the viewer manages', () => {
    viewer.role = MemberRole.CREATOR;
    viewer.isAllOrganizations = true;
    expect(canManage()).toBe(true);
  });
});
