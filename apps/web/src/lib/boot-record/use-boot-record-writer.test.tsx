// @vitest-environment jsdom
import { resolveOrganizationModulePreferences } from '@genfeedai/contracts/constants';
import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  parseBootRecord,
  readBootRecordText,
} from '@/lib/boot-record/boot-record';
import { createBootRecord } from '@/lib/boot-record/boot-record.fixture';
import { useBootRecordWriter } from '@/lib/boot-record/use-boot-record-writer';
import type { BootRailSnapshot } from '@/props/layout/boot-record.props';

vi.mock(
  '@genfeedai/contexts/user/organization-context/organization-context',
  () => ({
    useRoutedOrganization: () => ({
      confirmedOrganizationId: 'org-1',
      isRouteConfirmed: true,
    }),
  }),
);
vi.mock('@genfeedai/hooks/auth/use-auth-identity/use-auth-identity', () => ({
  useAuthIdentity: () => ({ userId: 'user-1' }),
}));
vi.mock('@genfeedai/helpers/auth/auth.helper', () => ({
  getPlaywrightAuthState: () => null,
}));

const rail = {
  ...createBootRecord().rail,
  modulePreferences: resolveOrganizationModulePreferences(
    { hasOrganizationBilling: true, moduleOverrides: {} },
    {},
  ),
};
const railWhileLoading: BootRailSnapshot = { ...rail, moduleAccess: null };

describe('useBootRecordWriter', () => {
  beforeEach(() => {
    window.localStorage.clear();
    document.cookie = 'genfeed_session_tag=tag-1; path=/';
  });

  it('stores the rail once its module settings have loaded', () => {
    const { rerender } = renderHook(
      (current) => useBootRecordWriter('acme', current),
      { initialProps: railWhileLoading },
    );
    expect(readBootRecordText()).toBeNull();

    rerender(rail);

    expect(
      parseBootRecord(readBootRecordText(), {
        buildId: 'development',
        now: Date.now(),
      }),
    ).toMatchObject({ organizationId: 'org-1', rail, userId: 'user-1' });
  });
});
