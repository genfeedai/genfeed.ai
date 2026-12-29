import { MemberRole } from '@genfeedai/contracts';
import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useCanManageAsset } from './use-can-manage-asset';

const context = vi.hoisted(() => ({
  user: undefined as
    | { currentUser: { id: string } | null; memberRole?: string | null }
    | undefined,
}));

vi.mock('@genfeedai/contexts/user/user-context/user-context', () => ({
  useOptionalUser: () => context.user,
}));

const canManage = (userId: string | null) =>
  renderHook(() => useCanManageAsset({ userId })).result.current;

describe('useCanManageAsset', () => {
  beforeEach(() => {
    context.user = {
      currentUser: { id: 'me' },
      memberRole: MemberRole.CREATOR,
    };
  });

  it('lets the creator manage their own asset and no colleague’s', () => {
    expect(canManage('me')).toBe(true);
    expect(canManage('colleague')).toBe(false);
  });

  it.each([MemberRole.OWNER, MemberRole.ADMIN])(
    'lets an organization %s manage a colleague’s asset',
    (memberRole) => {
      context.user = { currentUser: { id: 'me' }, memberRole };
      expect(canManage('colleague')).toBe(true);
    },
  );

  it('leaves the decision to the API while the role or creator is unknown', () => {
    expect(canManage(null)).toBe(true);
    context.user = undefined;
    expect(canManage('colleague')).toBe(true);
  });
});
