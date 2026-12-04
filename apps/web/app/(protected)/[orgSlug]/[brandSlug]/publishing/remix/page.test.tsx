import { APP_ROUTES } from '@genfeedai/contracts/constants';
import { assertSourceHasExport } from '@shared/pages/sourceContractTestUtils';
import { Suspense } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import PostsRemixPage from './page';
import PostsRemixRedirect from './posts-remix-redirect';

const mocks = vi.hoisted(() => ({
  redirect: vi.fn(),
}));

vi.mock('next/navigation', () => ({
  redirect: (url: string) => mocks.redirect(url),
}));

assertSourceHasExport(
  'app/(protected)/[orgSlug]/[brandSlug]/publishing/remix/page.tsx',
);

describe('PostsRemixPage', () => {
  beforeEach(() => {
    mocks.redirect.mockClear();
  });

  it('wraps the remix redirect in a Suspense boundary without awaiting params at top level', () => {
    const element = PostsRemixPage({
      params: Promise.resolve({
        brandSlug: 'moonrise',
        orgSlug: 'acme',
      }),
      searchParams: Promise.resolve({}),
    });

    expect(element.type).toBe(Suspense);
  });

  it('sends remix into Studio instead of the retired variations page', async () => {
    await PostsRemixRedirect({
      params: Promise.resolve({
        brandSlug: 'moonrise',
        orgSlug: 'acme',
      }),
    });

    expect(mocks.redirect).toHaveBeenCalledWith(
      `/acme/moonrise${APP_ROUTES.STUDIO.PLAYGROUND}`,
    );
  });
});
