import { assertSourceHasExport } from '@shared/pages/sourceContractTestUtils';
import { Suspense } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import SettingsOrganizationSubscriptionRoute from './page';
import SettingsOrganizationSubscriptionContent from './subscription-route-content';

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

vi.mock('../../(pages)/organization/subscription/content', () => ({
  default: () => null,
}));

assertSourceHasExport(
  'app/(protected)/[orgSlug]/~/settings/(organization)/subscription/page.tsx',
);

describe('SettingsOrganizationSubscriptionRoute', () => {
  beforeEach(() => {
    mocks.hasBilling = false;
    mocks.redirect.mockClear();
  });

  it('wraps subscription content in a Suspense boundary without awaiting params at top level', () => {
    const element = SettingsOrganizationSubscriptionRoute({
      params: Promise.resolve({ orgSlug: 'acme' }),
    });

    expect(element.type).toBe(Suspense);
  });

  it('redirects to credits when organization billing is off', async () => {
    await expect(
      SettingsOrganizationSubscriptionContent({
        params: Promise.resolve({ orgSlug: 'acme' }),
      }),
    ).rejects.toThrow('NEXT_REDIRECT');
    expect(mocks.redirect).toHaveBeenCalledWith('/acme/~/settings/credits');
  });

  it('renders subscription content when organization billing is enabled', async () => {
    mocks.hasBilling = true;
    const element = await SettingsOrganizationSubscriptionContent({
      params: Promise.resolve({ orgSlug: 'acme' }),
    });

    expect(element).toBeTruthy();
    expect(mocks.redirect).not.toHaveBeenCalled();
  });
});
