import { render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../../../messages/en/common.json';
import OrganizationSettingsPages from './OrganizationSettingsPages';

const viewer = vi.hoisted(() => ({
  billing: { account: null, isLoading: false } as {
    account: { callerRole: string | null } | null;
    isLoading: boolean;
  },
  hasNoAssignedBrand: true,
  isRoleLoading: false,
  isSuperAdmin: false,
  memberRole: 'creator' as string | null,
}));

vi.mock('@genfeedai/config/license', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@genfeedai/config/license')>()),
  hasOrganizationBillingHint: () => true,
}));
vi.mock(
  '@genfeedai/contexts/providers/access-state/access-state.provider',
  () => ({
    useAccessState: () => ({
      accessState: viewer.memberRole ? { memberRole: viewer.memberRole } : null,
      isLoading: viewer.isRoleLoading,
      isSuperAdmin: viewer.isSuperAdmin,
    }),
  }),
);
vi.mock(
  '@genfeedai/hooks/data/use-billing-account/use-billing-account',
  () => ({ useBillingAccount: () => viewer.billing }),
);

vi.mock(
  '@/hooks/navigation/use-has-no-assigned-brand/use-has-no-assigned-brand',
  () => ({
    useCanReadBrandData: () => !viewer.hasNoAssignedBrand,
    useHasNoAssignedBrand: () => viewer.hasNoAssignedBrand,
  }),
);
vi.mock('next/dynamic', () => ({
  default: () => () => <p>The page itself</p>,
}));
vi.mock('@providers/elements/elements.provider', () => ({
  default: ({ children }: { children: ReactNode }) => children,
}));
vi.mock('@providers/promptbar/promptbar.provider', () => ({
  default: ({
    children,
    enabled,
  }: {
    children: ReactNode;
    enabled: boolean;
  }) => (
    <>
      {enabled ? <p>Prompt catalogs on</p> : null}
      {children}
    </>
  ),
}));
vi.mock('@app-i18n/AppPageIntlProvider', () => ({
  default: ({ children }: { children: ReactNode }) => children,
}));

const open = (page: string) =>
  render(
    <NextIntlClientProvider locale="en" messages={{ common: messages }}>
      <OrganizationSettingsPages page={page} />
    </NextIntlClientProvider>,
  );

describe('OrganizationSettingsPages', () => {
  beforeEach(() => {
    viewer.billing = { account: { callerRole: 'owner' }, isLoading: false };
    viewer.hasNoAssignedBrand = true;
    viewer.isRoleLoading = false;
    viewer.isSuperAdmin = false;
    viewer.memberRole = 'creator';
  });

  it.each(['earnings', 'usage'])(
    'shows a member without a brand whom to ask on %s',
    (page) => {
      open(page);
      screen.getByText('No brand is assigned to you');
      expect(screen.queryByText('The page itself')).toBeNull();
    },
  );

  it.each(['brands', 'credits', 'members', 'models', 'subscription'])(
    'keeps %s, which needs no brand',
    (page) => {
      open(page);
      screen.getByText('The page itself');
    },
  );

  it('loads the prompt catalogs on General only for a viewer with a brand', () => {
    const { unmount } = open('general');
    screen.getByText('The page itself');
    expect(screen.queryByText('Prompt catalogs on')).toBeNull();
    unmount();

    viewer.hasNoAssignedBrand = false;
    open('general');
    screen.getByText('Prompt catalogs on');
  });

  it('keeps every page for a member with a brand', () => {
    viewer.hasNoAssignedBrand = false;
    open('usage');
    screen.getByText('The page itself');
  });

  it('tells a member who can use Memory, with or without a brand', () => {
    for (const hasNoAssignedBrand of [true, false]) {
      viewer.hasNoAssignedBrand = hasNoAssignedBrand;
      const { unmount } = open('memory');
      screen.getByText('An owner or admin of this organization can do this.');
      expect(screen.queryByText('The page itself')).toBeNull();
      unmount();
    }
  });

  it.each(['owner', 'admin'])('opens Memory for an %s', (memberRole) => {
    viewer.memberRole = memberRole;
    viewer.hasNoAssignedBrand = false;
    open('memory');
    screen.getByText('The page itself');
  });

  it('opens Memory for a platform administrator, whom the API lets in', () => {
    viewer.isSuperAdmin = true;
    open('memory');
    screen.getByText('The page itself');
  });

  it('holds Memory back while the role loads, and refuses nobody without one', () => {
    viewer.memberRole = null;
    viewer.isRoleLoading = true;
    const { unmount } = open('memory');
    expect(screen.queryByText('The page itself')).toBeNull();
    expect(screen.queryByText(/An owner or admin/)).toBeNull();
    unmount();

    viewer.isRoleLoading = false;
    open('memory');
    screen.getByText('The page itself');
  });

  it('tells a member outside the billing account who can use Affiliates', () => {
    viewer.billing = { account: { callerRole: null }, isLoading: false };
    open('referrals');
    screen.getByText('An owner or admin of this organization can do this.');
    expect(screen.queryByText('The page itself')).toBeNull();
  });

  it('never sends an admin outside the billing account to an admin', () => {
    viewer.memberRole = 'admin';
    viewer.billing = { account: { callerRole: null }, isLoading: false };
    open('referrals');
    screen.getByText('This page is for the billing account');
    expect(screen.queryByText(/An owner or admin/)).toBeNull();
    expect(screen.queryByText('The page itself')).toBeNull();
  });

  it('keeps Affiliates for a member who is on the billing account', () => {
    viewer.billing = { account: { callerRole: 'viewer' }, isLoading: false };
    open('referrals');
    screen.getByText('The page itself');
  });

  it('holds Affiliates back while the account loads, and opens it when that fails', () => {
    viewer.billing = { account: null, isLoading: true };
    const { unmount } = open('referrals');
    expect(screen.queryByText('The page itself')).toBeNull();
    unmount();

    viewer.billing = { account: null, isLoading: false };
    open('referrals');
    screen.getByText('The page itself');
  });
});
