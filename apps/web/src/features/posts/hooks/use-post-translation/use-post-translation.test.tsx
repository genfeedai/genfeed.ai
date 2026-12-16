import type { ContentLanguage } from '@genfeedai/contracts/api-types/contracts/content-language.contract';
import type { IPost } from '@genfeedai/contracts/interfaces';
import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { usePostTranslation } from '@/features/posts/hooks/use-post-translation/use-post-translation';

const mocks = vi.hoisted(() => ({
  error: vi.fn(),
  open: vi.fn(),
  push: vi.fn(),
  success: vi.fn(),
  translate: vi.fn(),
  warning: vi.fn(),
}));

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import(
    '../../../../../tests/next-intl.stub'
  );
  return { useLocale: () => 'en', useTranslations: translateFromCatalog };
});
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: mocks.push }),
}));
vi.mock('@hooks/navigation/use-org-url', () => ({
  useOrgUrl: () => ({ href: (path: string) => `/acme${path}` }),
}));
vi.mock('@hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: () => async () => ({ translate: mocks.translate }),
}));
vi.mock(
  '@genfeedai/contexts/providers/global-modals/global-modals.hooks',
  () => ({
    usePostTranslateModal: () => ({ openPostTranslateModal: mocks.open }),
  }),
);
vi.mock('@services/core/notifications.service', () => ({
  NotificationsService: {
    getInstance: () => ({
      error: mocks.error,
      success: mocks.success,
      warning: mocks.warning,
    }),
  },
}));

const post = { id: 'post-1', label: 'Recap', language: 'en' } as IPost;

function submit(
  languages: ContentLanguage[],
  onTranslated?: () => void,
): Promise<void> {
  const { result } = renderHook(() => usePostTranslation({ onTranslated }));
  result.current.openPostTranslation(post);
  return mocks.open.mock.calls[0][1](languages);
}

describe('usePostTranslation', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('opens the draft when one language was translated', async () => {
    mocks.translate.mockResolvedValue({
      creditCost: 1,
      drafts: [{ id: 'post-fr' }],
      failedLanguages: [],
    });

    await submit(['fr']);

    expect(mocks.push.mock.calls[0][0]).toContain('post-fr');
    expect(mocks.success).toHaveBeenCalledWith('Translated draft created');
  });

  it('rereads the list and opens unpublished posts for several drafts', async () => {
    const onTranslated = vi.fn();
    mocks.translate.mockResolvedValue({
      creditCost: 2,
      drafts: [{ id: 'post-fr' }, { id: 'post-de' }],
      failedLanguages: [],
    });

    await submit(['fr', 'de'], onTranslated);

    expect(onTranslated).toHaveBeenCalled();
    expect(mocks.push.mock.calls[0][0]).toContain('not-posted');
  });

  it('names the languages that were not translated', async () => {
    mocks.translate.mockResolvedValue({
      creditCost: 1,
      drafts: [{ id: 'post-fr' }],
      failedLanguages: ['de', 'ja'],
    });

    await submit(['fr', 'de', 'ja']);

    expect(mocks.warning.mock.calls[0][0]).toContain('German and Japanese');
    expect(mocks.success).not.toHaveBeenCalled();
  });

  it("shows the server's reason and keeps the dialog open on failure", async () => {
    const failure = {
      errors: [
        { detail: 'This post has no text to translate.', status: '400' },
      ],
    };
    mocks.translate.mockRejectedValue(failure);

    await expect(submit(['fr'])).rejects.toBe(failure);

    expect(mocks.error).toHaveBeenCalledWith(
      'This post has no text to translate.',
    );
    expect(mocks.push).not.toHaveBeenCalled();
  });
});
