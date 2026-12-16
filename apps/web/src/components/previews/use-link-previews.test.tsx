import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { useLinkPreviews } from './use-link-previews';

const { getLinkPreview } = vi.hoisted(() => ({ getLinkPreview: vi.fn() }));

vi.mock('@hooks/auth/use-auth-identity/use-auth-identity', () => ({
  useAuthIdentity: () => ({ orgId: 'org-1', userId: 'user-1' }),
}));
vi.mock('@hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: () => async () => ({ getLinkPreview }),
}));

function wrapper({ children }: { children: ReactNode }) {
  return (
    <QueryClientProvider client={new QueryClient()}>
      {children}
    </QueryClientProvider>
  );
}

describe('useLinkPreviews', () => {
  beforeEach(() => {
    getLinkPreview.mockReset();
  });

  it('reads each shared link once and keys its card by the link', async () => {
    getLinkPreview.mockResolvedValue({
      description: null,
      imageUrl: 'https://example.com/a.png',
      title: 'Page A',
    });
    const { result } = renderHook(
      () =>
        useLinkPreviews([
          'See https://example.com/a.',
          'Again https://example.com/a',
          'No link',
        ]),
      { wrapper },
    );

    await waitFor(() =>
      expect(result.current['https://example.com/a']).toEqual({
        description: undefined,
        imageUrl: 'https://example.com/a.png',
        title: 'Page A',
        url: 'https://example.com/a',
      }),
    );
    expect(getLinkPreview).toHaveBeenCalledTimes(1);
  });

  it('has no card for a page that cannot be read', async () => {
    getLinkPreview.mockResolvedValue(null);
    const { result } = renderHook(
      () => useLinkPreviews(['https://example.com/gone']),
      { wrapper },
    );

    await waitFor(() => expect(getLinkPreview).toHaveBeenCalled());
    expect(result.current['https://example.com/gone']).toBeUndefined();
  });
});
