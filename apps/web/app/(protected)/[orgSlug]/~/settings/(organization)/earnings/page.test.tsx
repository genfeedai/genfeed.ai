import { assertSourceHasExport } from '@shared/pages/sourceContractTestUtils';
import { Suspense } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import SettingsOrganizationEarningsContent from './earnings-route-content';
import SettingsOrganizationEarningsRoute from './page';

const mocks = vi.hoisted(() => ({
  hasBilling: false,
  redirect: vi.fn((_url: string) => {
    throw new Error('NEXT_REDIRECT');
  }),
}));

vi.mock('@genfeedai/config/license', () => ({
  hasOrganizationBillingHint: () => mocks.hasBilling,
}));

vi.mock('next/navigation', () => ({
  redirect: (url: string) => mocks.redirect(url),
}));

vi.mock('../../(pages)/organization/earnings/content', () => ({
  default: () => null,
}));

assertSourceHasExport(
  'app/(protected)/[orgSlug]/~/settings/(organization)/earnings/page.tsx',
);

describe('SettingsOrganizationEarningsRoute', () => {
  beforeEach(() => {
    mocks.hasBilling = false;
    mocks.redirect.mockClear();
  });

  it('wraps earnings content in a Suspense boundary without awaiting params at top level', () => {
    const element = SettingsOrganizationEarningsRoute({
      params: Promise.resolve({ orgSlug: 'acme' }),
    });

    expect(element.type).toBe(Suspense);
  });

  it('redirects to credits when organization billing is off', async () => {
    await expect(
      SettingsOrganizationEarningsContent({
        params: Promise.resolve({ orgSlug: 'acme' }),
      }),
    ).rejects.toThrow('NEXT_REDIRECT');
    expect(mocks.redirect).toHaveBeenCalledWith('/acme/~/settings/credits');
  });

  it('renders earnings content when organization billing is enabled', async () => {
    mocks.hasBilling = true;
    const element = await SettingsOrganizationEarningsContent({
      params: Promise.resolve({ orgSlug: 'acme' }),
    });

    expect(element).toBeTruthy();
    expect(mocks.redirect).not.toHaveBeenCalled();
  });
});
