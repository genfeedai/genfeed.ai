import type { ContentLanguage } from '@genfeedai/contracts/api-types/contracts/content-language.contract';
import type { IPost } from '@genfeedai/contracts/interfaces';
import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { usePostTranslation } from '@/features/posts/hooks/use-post-translation/use-post-translation';

type Submit = (languages: ContentLanguage[]) => Promise<void>;

const mocks = vi.hoisted(() => ({ translate: vi.fn() }));

/** What the user ends up with: notices shown, pages opened, the open dialog. */
const screen = vi.hoisted(() => ({
  notices: [] as { kind: string; text: string }[],
  pages: [] as string[],
  submit: undefined as unknown,
}));

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import(
    '../../../../../tests/next-intl.stub'
  );
  return { useLocale: () => 'en', useTranslations: translateFromCatalog };
});
vi.mock('next/navigation', () => ({
  useRouter: () => ({
    push: (path: string) => {
      screen.pages.push(path);
    },
  }),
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
    usePostTranslateModal: () => ({
      openPostTranslateModal: (_post: unknown, onSubmit: unknown) => {
        screen.submit = onSubmit;
      },
    }),
  }),
);
vi.mock('@services/core/notifications.service', () => ({
  NotificationsService: {
    getInstance: () => {
      const show = (kind: string) => (text: string) => {
        screen.notices.push({ kind, text });
      };
      return {
        error: show('error'),
        success: show('success'),
        warning: show('warning'),
      };
    },
  },
}));

const post = { id: 'post-1', label: 'Recap', language: 'en' } as IPost;

function submit(
  languages: ContentLanguage[],
  onTranslated?: () => void,
): Promise<void> {
  const { result } = renderHook(() => usePostTranslation({ onTranslated }));
  result.current.openPostTranslation(post);
  return (screen.submit as Submit)(languages);
}

describe('usePostTranslation', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    screen.notices = [];
    screen.pages = [];
    screen.submit = undefined;
  });

  it('opens the draft when one language was translated', async () => {
    mocks.translate.mockResolvedValue({
      creditCost: 1,
      drafts: [{ id: 'post-fr' }],
      failedLanguages: [],
    });

    await submit(['fr']);

    expect(screen.pages).toEqual([expect.stringContaining('post-fr')]);
    expect(screen.notices).toEqual([
      { kind: 'success', text: 'Translated draft created' },
    ]);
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
    expect(screen.pages).toEqual([expect.stringContaining('not-posted')]);
  });

  it('names the languages that were not translated', async () => {
    mocks.translate.mockResolvedValue({
      creditCost: 1,
      drafts: [{ id: 'post-fr' }],
      failedLanguages: ['de', 'ja'],
    });

    await submit(['fr', 'de', 'ja']);

    expect(screen.notices).toEqual([
      {
        kind: 'warning',
        text: expect.stringContaining('German and Japanese'),
      },
    ]);
  });

  it("shows the server's reason and keeps the dialog open on failure", async () => {
    const failure = {
      errors: [
        { detail: 'This post has no text to translate.', status: '400' },
      ],
    };
    mocks.translate.mockRejectedValue(failure);

    await expect(submit(['fr'])).rejects.toBe(failure);

    expect(screen.notices).toEqual([
      { kind: 'error', text: 'This post has no text to translate.' },
    ]);
    expect(screen.pages).toEqual([]);
  });
});
