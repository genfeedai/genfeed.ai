import '@testing-library/jest-dom/vitest';
import { SocialSourcePlatform, SocialSourceType } from '@genfeedai/contracts';
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import FollowSourceModal, {
  candidateKey,
  normalizeSearchQuery,
} from './FollowSourceModal';

const validateSourceMock = vi.fn();
const postMock = vi.fn();
const syncSourceMock = vi.fn();
const importPostMock = vi.fn();

const socialSourcesServiceMock = {
  importPost: importPostMock,
  post: postMock,
  syncSource: syncSourceMock,
  validateSource: validateSourceMock,
};

vi.mock('next-intl', () => ({
  useTranslations:
    () => (key: string, values?: Record<string, string | number>) => {
      const messages: Record<string, string> = {
        byAuthor: 'by @{author}',
        description:
          'Search a handle to follow accounts on X, Instagram, and TikTok — or paste a post link to import that exact post.',
        emptyHint:
          'Try a public handle to follow accounts, or paste a post link (X, Instagram, or TikTok) to import that exact post.',
        following: 'Following',
        list: 'List',
        listHint: 'Posts from every member of this list',
        lookingUp: 'Looking up accounts across platforms…',
        noAccounts: 'No accounts found for that handle.',
        notFound: 'Not found',
        postChoice:
          'This link points to one specific post. Import saves it as an Imported source with its URL and author. It does not add brand Knowledge or start generation.',
        'platforms.instagram': 'Instagram',
        'platforms.linkedin': 'LinkedIn',
        'platforms.threads': 'Threads',
        'platforms.tiktok': 'TikTok',
        'platforms.twitter': 'X',
        'platforms.youtube': 'YouTube',
        postLabel: '{platform} post',
        search: 'Search',
        searchHint: 'Newest Threads posts with these words',
        title: 'Follow sources',
      };
      return (messages[key] ?? key).replace(
        /\{(\w+)\}/g,
        (_match, name: string) => String(values?.[name] ?? ''),
      );
    },
}));

vi.mock('next/image', () => ({
  default: (props: React.ImgHTMLAttributes<HTMLImageElement>) => (
    <img {...props} alt={props.alt || ''} />
  ),
}));

vi.mock('@hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: () => async () => socialSourcesServiceMock,
}));

vi.mock('@services/core/logger.service', () => ({
  logger: {
    error: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
  },
}));

vi.mock('@services/core/notifications.service', () => ({
  NotificationsService: {
    getInstance: () => ({
      error: vi.fn(),
      success: vi.fn(),
    }),
  },
}));

vi.mock('@services/social/social-sources.service', () => ({
  SocialSourcesService: {
    getInstance: () => socialSourcesServiceMock,
  },
}));

describe('normalizeSearchQuery', () => {
  it('extracts handles from x.com profile URLs', () => {
    expect(normalizeSearchQuery('https://x.com/VincentShipsIt')).toBe(
      'vincentshipsit',
    );
    expect(normalizeSearchQuery('https://x.com/@VincentShipsIt')).toBe(
      'vincentshipsit',
    );
  });

  it('normalizes bare handles', () => {
    expect(normalizeSearchQuery('@VincentShipsIt')).toBe('vincentshipsit');
    expect(normalizeSearchQuery('  VincentShipsIt  ')).toBe('vincentshipsit');
  });
});

describe('candidateKey', () => {
  it('builds a stable platform:handle key', () => {
    expect(candidateKey(SocialSourcePlatform.TWITTER, 'VincentShipsIt')).toBe(
      'twitter:vincentshipsit',
    );
  });
});

describe('FollowSourceModal', () => {
  beforeEach(() => {
    validateSourceMock.mockReset();
    postMock.mockReset();
    syncSourceMock.mockReset();
    importPostMock.mockReset();

    validateSourceMock.mockImplementation(async (platform: string) => {
      if (platform === SocialSourcePlatform.TWITTER) {
        return {
          avatarUrl: 'https://pbs.twimg.com/profile_images/abc_normal.jpg',
          displayName: 'Vincent e/acc',
          followersCount: 72,
          handle: 'vincentshipsit',
          platform: SocialSourcePlatform.TWITTER,
          profileUrl: 'https://x.com/vincentshipsit',
          valid: true,
        };
      }

      return {
        error: `All source collectors failed for ${platform}/@vincentshipsit`,
        valid: false,
      };
    });
  });

  async function searchForHandle(handle = 'https://x.com/VincentShipsIt') {
    render(
      <FollowSourceModal
        brandId="brand-1"
        existingSources={[]}
        open
        onFollowed={vi.fn()}
        onOpenChange={vi.fn()}
      />,
    );

    const searchInput = screen.getByLabelText('Search');
    fireEvent.change(searchInput, { target: { value: handle } });
    fireEvent.click(screen.getByRole('button', { name: 'Search' }));

    await waitFor(() => {
      expect(screen.getByText('1 account available')).toBeInTheDocument();
    });
  }

  it('auto-selects a valid X match so Follow is enabled after search', async () => {
    await searchForHandle();

    const row = screen.getByRole('button', {
      name: 'Select X @vincentshipsit',
    });
    expect(row).toHaveAttribute('aria-pressed', 'true');
    expect(
      await within(row).findByRole('img', { name: 'Vincent e/acc' }),
    ).toHaveAttribute(
      'src',
      'https://pbs.twimg.com/profile_images/abc_normal.jpg',
    );

    expect(within(row).getByText('72 followers')).toBeInTheDocument();

    const followButton = screen.getByRole('button', {
      name: /Follow selected/i,
    });
    expect(followButton).not.toBeDisabled();
  });

  it('toggles selection when the account row is clicked', async () => {
    const user = userEvent.setup();
    await searchForHandle();

    const row = screen.getByRole('button', {
      name: 'Select X @vincentshipsit',
    });
    expect(row).toHaveAttribute('aria-pressed', 'true');

    await user.click(row);
    expect(row).toHaveAttribute('aria-pressed', 'false');
    expect(
      screen.getByRole('button', { name: /Follow selected/i }),
    ).toBeDisabled();

    await user.click(row);
    expect(row).toHaveAttribute('aria-pressed', 'true');
    expect(
      screen.getByRole('button', { name: /Follow selected/i }),
    ).not.toBeDisabled();
  });

  it('does not select Not found platforms', async () => {
    await searchForHandle();

    const results = screen.getByRole('group', {
      name: 'Source search results',
    });
    expect(within(results).getAllByText('Not found')).toHaveLength(4);
    // Unavailable matches stay reachable tiles that cannot be pressed.
    const unavailable = within(results)
      .getAllByRole('button')
      .filter((tile) => tile.getAttribute('aria-disabled') === 'true');
    expect(unavailable).toHaveLength(4);
    expect(unavailable[0]).toHaveAccessibleDescription(
      /All source collectors failed/,
    );
    fireEvent.click(unavailable[0] as HTMLElement);
    expect(unavailable[0]).toHaveAttribute('aria-pressed', 'false');
    expect(
      screen.queryByRole('button', {
        name: /Select Instagram @vincentshipsit/i,
      }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', {
        name: /Select TikTok @vincentshipsit/i,
      }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', {
        name: /Select YouTube @vincentshipsit/i,
      }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', {
        name: /Select LinkedIn @vincentshipsit/i,
      }),
    ).not.toBeInTheDocument();
  });

  it('surfaces a valid YouTube or LinkedIn match as a selectable candidate', async () => {
    validateSourceMock.mockImplementation(async (platform: string) => {
      if (
        platform === SocialSourcePlatform.YOUTUBE ||
        platform === SocialSourcePlatform.LINKEDIN
      ) {
        return {
          displayName: 'Vincent e/acc',
          handle: 'vincentshipsit',
          platform,
          valid: true,
        };
      }

      return {
        error: `All source collectors failed for ${platform}/@vincentshipsit`,
        valid: false,
      };
    });

    render(
      <FollowSourceModal
        brandId="brand-1"
        existingSources={[]}
        open
        onFollowed={vi.fn()}
        onOpenChange={vi.fn()}
      />,
    );

    fireEvent.change(screen.getByLabelText('Search'), {
      target: { value: 'https://x.com/VincentShipsIt' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Search' }));

    await waitFor(() => {
      expect(
        screen.getByRole('button', {
          name: 'Select YouTube @vincentshipsit',
        }),
      ).toBeInTheDocument();
    });
    expect(
      screen.getByRole('button', {
        name: 'Select LinkedIn @vincentshipsit',
      }),
    ).toBeInTheDocument();
  });

  it('follows only the selected valid account', async () => {
    const user = userEvent.setup();
    const onFollowed = vi.fn();
    const onOpenChange = vi.fn();

    postMock.mockResolvedValue({ id: 'source-1' });
    syncSourceMock.mockResolvedValue({ count: 3 });

    render(
      <FollowSourceModal
        brandId="brand-1"
        existingSources={[]}
        open
        onFollowed={onFollowed}
        onOpenChange={onOpenChange}
      />,
    );

    fireEvent.change(screen.getByLabelText('Search'), {
      target: { value: 'vincentshipsit' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Search' }));

    await waitFor(() => {
      expect(screen.getByText('1 account available')).toBeInTheDocument();
    });

    await user.click(screen.getByRole('button', { name: /Follow selected/i }));

    await waitFor(() => {
      expect(postMock).toHaveBeenCalledTimes(1);
    });

    expect(postMock).toHaveBeenCalledWith(
      expect.objectContaining({
        handle: 'vincentshipsit',
        platform: SocialSourcePlatform.TWITTER,
      }),
    );
    expect(syncSourceMock).toHaveBeenCalledWith('source-1', {
      brandId: 'brand-1',
      limit: 25,
    });
    expect(onFollowed).toHaveBeenCalled();
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('follows a pasted X List as one list source', async () => {
    const user = userEvent.setup();
    const listUrl = 'https://x.com/i/lists/1234567890';
    validateSourceMock.mockResolvedValue({
      displayName: 'AI founders',
      handle: '1234567890',
      platform: SocialSourcePlatform.TWITTER,
      profileUrl: listUrl,
      valid: true,
    });
    postMock.mockResolvedValue({ id: 'source-1' });
    syncSourceMock.mockResolvedValue({ count: 3 });

    render(
      <FollowSourceModal
        brandId="brand-1"
        existingSources={[]}
        open
        onFollowed={vi.fn()}
        onOpenChange={vi.fn()}
      />,
    );
    fireEvent.change(screen.getByLabelText('Search'), {
      target: { value: ` ${listUrl} ` },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Search' }));

    const tile = await screen.findByRole('button', {
      name: 'Select X AI founders',
    });
    expect(within(tile).getByText('List')).toBeInTheDocument();
    expect(screen.queryByText('@1234567890')).not.toBeInTheDocument();
    // A list exists on X only, so no other platform is asked about it.
    expect(validateSourceMock.mock.calls).toEqual([
      [SocialSourcePlatform.TWITTER, listUrl],
    ]);

    await user.click(screen.getByRole('button', { name: /Follow selected/i }));

    await waitFor(() => {
      expect(postMock).toHaveBeenCalledWith(
        expect.objectContaining({
          handle: '1234567890',
          platform: SocialSourcePlatform.TWITTER,
          sourceType: SocialSourceType.LIST,
        }),
      );
    });
  });

  describe('Threads keyword search', () => {
    function mockSearch(phrase: string, isXValid: boolean) {
      validateSourceMock.mockImplementation(async (platform: string) => {
        if (platform === SocialSourcePlatform.THREADS) {
          return {
            displayName: phrase,
            handle: phrase,
            platform,
            profileUrl: `https://www.threads.com/search?q=${encodeURIComponent(phrase)}`,
            sourceType: SocialSourceType.SEARCH,
            valid: true,
          };
        }
        return isXValid && platform === SocialSourcePlatform.TWITTER
          ? { handle: phrase, platform, valid: true }
          : { error: 'Not found', valid: false };
      });
    }

    function search(value: string) {
      render(
        <FollowSourceModal
          brandId="brand-1"
          existingSources={[]}
          open
          onFollowed={vi.fn()}
          onOpenChange={vi.fn()}
        />,
      );
      fireEvent.change(screen.getByLabelText('Search'), { target: { value } });
      fireEvent.click(screen.getByRole('button', { name: 'Search' }));
    }

    it('follows several words as one search, on Threads only', async () => {
      const user = userEvent.setup();
      mockSearch('ai video', false);
      postMock.mockResolvedValue({ id: 'source-1' });
      syncSourceMock.mockResolvedValue({ count: 3 });

      search('AI video');

      const tile = await screen.findByRole('button', {
        name: 'Select Threads “ai video”',
      });
      expect(tile).toHaveAttribute('aria-pressed', 'true');
      expect(within(tile).getByText('Search')).toBeInTheDocument();
      expect(screen.queryByText('@ai video')).not.toBeInTheDocument();
      expect(validateSourceMock.mock.calls).toEqual([
        [SocialSourcePlatform.THREADS, 'AI video'],
      ]);

      await user.click(
        screen.getByRole('button', { name: /Follow selected/i }),
      );

      await waitFor(() => {
        expect(postMock).toHaveBeenCalledWith(
          expect.objectContaining({
            handle: 'ai video',
            platform: SocialSourcePlatform.THREADS,
            sourceType: SocialSourceType.SEARCH,
          }),
        );
      });
    });

    it('offers a single word as a search without selecting it', async () => {
      mockSearch('genfeed', true);

      search('genfeed');

      expect(
        await screen.findByRole('button', {
          name: 'Select Threads “genfeed”',
        }),
      ).toHaveAttribute('aria-pressed', 'false');
      expect(
        screen.getByRole('button', { name: 'Select X @genfeed' }),
      ).toHaveAttribute('aria-pressed', 'true');
    });

    it.each(['@genfeed', 'https://x.com/genfeed'])(
      'does not search Threads for %s, which names an account',
      async (value) => {
        mockSearch('genfeed', true);

        search(value);

        await screen.findByRole('button', { name: 'Select X @genfeed' });
        expect(validateSourceMock).not.toHaveBeenCalledWith(
          SocialSourcePlatform.THREADS,
          expect.anything(),
        );
      },
    );
  });

  describe('post URL import choice (#2660)', () => {
    const postUrl = 'https://x.com/VincentShipsIt/status/1234567890';

    function renderModal(
      overrides: { onFollowed?: () => void; onOpenChange?: () => void } = {},
    ) {
      render(
        <FollowSourceModal
          brandId="brand-1"
          existingSources={[]}
          open
          onFollowed={overrides.onFollowed ?? vi.fn()}
          onOpenChange={overrides.onOpenChange ?? vi.fn()}
        />,
      );
    }

    it('shows the import/follow choice instead of searching — the silent-follow regression', async () => {
      renderModal();

      fireEvent.change(screen.getByLabelText('Search'), {
        target: { value: postUrl },
      });

      expect(
        await screen.findByRole('button', { name: 'Import post' }),
      ).toBeInTheDocument();
      expect(screen.getByText(/does not add brand Knowledge/)).toBeVisible();
      expect(
        screen.getByRole('button', {
          name: 'Follow @vincentshipsit instead',
        }),
      ).toBeInTheDocument();
      expect(
        screen.queryByRole('button', { name: 'Search' }),
      ).not.toBeInTheDocument();

      // Enter must not create or search anything without an explicit choice.
      const form = screen.getByLabelText('Search').closest('form');
      expect(form).not.toBeNull();
      fireEvent.submit(form as HTMLFormElement);
      expect(validateSourceMock).not.toHaveBeenCalled();
      expect(importPostMock).not.toHaveBeenCalled();
      expect(postMock).not.toHaveBeenCalled();
    });

    it('imports the exact post when Import post is chosen', async () => {
      const user = userEvent.setup();
      const onFollowed = vi.fn();
      const onOpenChange = vi.fn();
      importPostMock.mockResolvedValue({
        deduplicated: false,
        post: { id: 'post-1' },
        source: { id: 'container-1' },
      });

      renderModal({ onFollowed, onOpenChange });

      fireEvent.change(screen.getByLabelText('Search'), {
        target: { value: postUrl },
      });
      await user.click(
        await screen.findByRole('button', { name: 'Import post' }),
      );

      await waitFor(() => {
        expect(importPostMock).toHaveBeenCalledWith(postUrl, {
          brandId: 'brand-1',
        });
      });
      expect(postMock).not.toHaveBeenCalled();
      expect(onFollowed).toHaveBeenCalled();
      expect(onOpenChange).toHaveBeenCalledWith(false);
    });

    it('runs the account search when Follow instead is chosen', async () => {
      const user = userEvent.setup();
      renderModal();

      fireEvent.change(screen.getByLabelText('Search'), {
        target: { value: postUrl },
      });
      await user.click(
        await screen.findByRole('button', {
          name: 'Follow @vincentshipsit instead',
        }),
      );

      await waitFor(() => {
        expect(screen.getByText('1 account available')).toBeInTheDocument();
      });
      expect(importPostMock).not.toHaveBeenCalled();
      // Following still requires the explicit Follow selected click.
      expect(postMock).not.toHaveBeenCalled();
    });
  });
});
