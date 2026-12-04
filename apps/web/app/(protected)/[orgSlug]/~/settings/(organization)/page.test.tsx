import { Suspense } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import OrganizationSettingsRedirect from './organization-settings-redirect';
import OrganizationSettingsIndexPage from './page';

const redirect = vi.hoisted(() => vi.fn());

vi.mock('next/navigation', () => ({ redirect }));

describe('OrganizationSettingsIndexPage', () => {
  beforeEach(() => {
    redirect.mockReset();
  });

  it('wraps the redirect in a Suspense boundary without awaiting params at top level', () => {
    const element = OrganizationSettingsIndexPage({
      params: Promise.resolve({ orgSlug: 'acme' }),
    });

    expect(element.type).toBe(Suspense);
  });

  it('sends the bare organization settings address to General settings', async () => {
    await OrganizationSettingsRedirect({
      params: Promise.resolve({ orgSlug: 'acme' }),
    });

    expect(redirect).toHaveBeenCalledWith('/acme/~/settings/general');
  });
});
