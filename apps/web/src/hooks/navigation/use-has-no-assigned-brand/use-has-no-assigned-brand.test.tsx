// @vitest-environment jsdom

import { MemberRole } from '@genfeedai/contracts';
import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  useCanReadBrandData,
  useHasNoAssignedBrand,
} from './use-has-no-assigned-brand';

const state = vi.hoisted(() => ({
  brands: [] as object[],
  isCloud: true,
  isResolved: true,
  role: undefined as string | undefined,
}));

vi.mock('@genfeedai/config/deployment', () => ({
  isCloudDeployment: () => state.isCloud,
}));
vi.mock(
  '@genfeedai/contexts/providers/access-state/access-state.provider',
  () => ({
    useAccessState: () => ({
      accessState: state.role ? { memberRole: state.role } : null,
    }),
  }),
);
vi.mock('@genfeedai/contexts/user/brand-context/brand-context', () => ({
  useBrand: () => ({
    brands: state.brands,
    isBrandScopeResolved: state.isResolved,
  }),
}));

const read = () => renderHook(() => useHasNoAssignedBrand()).result.current;

describe('useHasNoAssignedBrand', () => {
  beforeEach(() => {
    state.brands = [];
    state.isCloud = true;
    state.isResolved = true;
    state.role = MemberRole.USER;
  });

  it.each([
    MemberRole.USER,
    MemberRole.CREATOR,
    MemberRole.ANALYTICS,
    MemberRole.SUPPORT,
  ])('is true for a %s without a brand', (role) => {
    state.role = role;
    expect(read()).toBe(true);
  });

  it.each([MemberRole.OWNER, MemberRole.ADMIN])(
    'is false for an %s of an organization without a brand yet',
    (role) => {
      state.role = role;
      expect(read()).toBe(false);
    },
  );

  it('is false with a brand', () => {
    state.brands = [{ id: 'brand-1' }];
    expect(read()).toBe(false);
  });

  it('is false while the brands or the role are loading', () => {
    state.isResolved = false;
    expect(read()).toBe(false);
    state.isResolved = true;
    state.role = undefined;
    expect(read()).toBe(false);
  });

  it('is false when self-hosted, where assignments are ignored', () => {
    state.isCloud = false;
    expect(read()).toBe(false);
  });
});

describe('useCanReadBrandData', () => {
  const canRead = () => renderHook(() => useCanReadBrandData()).result.current;

  beforeEach(() => {
    state.brands = [];
    state.isCloud = true;
    state.isResolved = true;
    state.role = MemberRole.CREATOR;
  });

  it('waits until both the brands and the role are known', () => {
    state.role = undefined;
    expect(canRead()).toBe(false);
    state.role = MemberRole.OWNER;
    state.isResolved = false;
    expect(canRead()).toBe(false);
    state.isResolved = true;
    expect(canRead()).toBe(true);
  });

  it('is false for a member without a brand and true with one', () => {
    expect(canRead()).toBe(false);
    state.brands = [{ id: 'brand-1' }];
    expect(canRead()).toBe(true);
  });

  it('is true when self-hosted, where assignments are ignored', () => {
    state.isCloud = false;
    state.role = undefined;
    expect(canRead()).toBe(true);
  });
});
