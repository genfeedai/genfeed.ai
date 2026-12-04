import { Suspense } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import BrandSettingsRedirect from './brand-settings-redirect';
import BrandSettingsIndexPage from './page';

const redirect = vi.hoisted(() => vi.fn());

vi.mock('next/navigation', () => ({ redirect }));

describe('BrandSettingsIndexPage', () => {
  beforeEach(() => {
    redirect.mockReset();
  });

  it('wraps the redirect in a Suspense boundary without awaiting params at top level', () => {
    const element = BrandSettingsIndexPage({
      params: Promise.resolve({
        brandSlug: 'vincentshipsit',
        orgSlug: 'genfeedai',
      }),
    });

    expect(element.type).toBe(Suspense);
  });

  it('sends the bare brand settings address to the brand Profile page', async () => {
    await BrandSettingsRedirect({
      params: Promise.resolve({
        brandSlug: 'vincentshipsit',
        orgSlug: 'genfeedai',
      }),
    });

    expect(redirect).toHaveBeenCalledWith(
      '/genfeedai/vincentshipsit/settings/profile',
    );
  });
});
