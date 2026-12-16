import { CaptionFormat, IngredientCategory } from '@genfeedai/contracts';
import { createIngredientFixture } from '@genfeedai/helpers/testing/entity-fixtures';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import IngredientTabsCaptions from '@/features/ingredients/components/tabs/captions/IngredientTabsCaptions';

const mocks = vi.hoisted(() => ({
  findCaptions: vi.fn(),
  postCaptions: vi.fn(),
  push: vi.fn(),
}));

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');

  return { useTranslations: translateFromCatalog };
});

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: mocks.push }),
}));

vi.mock('@genfeedai/hooks/auth/use-auth-identity/use-auth-identity', () => ({
  useAuthIdentity: () => ({ isSignedIn: true }),
}));

vi.mock('@genfeedai/hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: () => async () => ({
    findCaptions: mocks.findCaptions,
    postCaptions: mocks.postCaptions,
  }),
}));

vi.mock('@genfeedai/hooks/navigation/use-org-url', () => ({
  useOrgUrl: () => ({ href: (path: string) => `/acme/moonrise${path}` }),
}));

vi.mock('@ui/time/DateText', () => ({ default: () => null }));

describe('IngredientTabsCaptions', () => {
  it('opens the captioned video in the Library', async () => {
    mocks.findCaptions.mockResolvedValue([
      {
        content: 'Hello',
        format: CaptionFormat.SRT,
        id: 'caption-1',
        language: 'en',
      },
    ]);
    mocks.postCaptions.mockResolvedValue({ id: 'video-2' });

    render(
      <QueryClientProvider
        client={
          new QueryClient({ defaultOptions: { queries: { retry: false } } })
        }
      >
        <IngredientTabsCaptions
          ingredient={createIngredientFixture({
            category: IngredientCategory.VIDEO,
            id: 'video-1',
          })}
        />
      </QueryClientProvider>,
    );

    fireEvent.click(
      await screen.findByRole('button', { name: /generate video/i }),
    );

    await waitFor(() =>
      expect(mocks.push).toHaveBeenCalledWith(
        '/acme/moonrise/library/assets?type=video&asset=video-2',
      ),
    );
  });
});
