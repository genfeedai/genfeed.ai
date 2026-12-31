import {
  IngredientCategory,
  PostVisibility,
  TargetExecutionState,
} from '@genfeedai/contracts';
import type { IPost } from '@genfeedai/contracts/interfaces';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import YouTubePublishingSettings from '@/features/posts/components/posts/youtube-publishing/YouTubePublishingSettings';

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});
const { playlistQueryClient } = await vi.hoisted(async () => {
  const { QueryClient } = await import('@tanstack/react-query');
  return {
    playlistQueryClient: new QueryClient({
      defaultOptions: { queries: { retry: false } },
    }),
  };
});
const {
  updateTarget,
  ensureFromPost,
  getCover,
  getYouTubePlaylists,
  saveDownloadBlob,
  notifySuccess,
  notifyWarning,
} = vi.hoisted(() => ({
  getYouTubePlaylists: vi.fn(),
  updateTarget: vi.fn(),
  notifySuccess: vi.fn(),
  notifyWarning: vi.fn(),
  ensureFromPost: vi.fn(),
  getCover: vi.fn(),
  saveDownloadBlob: vi.fn(),
}));
vi.mock('@genfeedai/hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: () => () =>
    Promise.resolve({
      updateTarget,
      ensureFromPost,
      getCover,
      getYouTubePlaylists,
    }),
}));
vi.mock('@hooks/auth/use-authed-query/use-authed-query', async () => {
  const { useQuery } = await import('@tanstack/react-query');
  return {
    useAuthedQuery: ({
      queryFn,
      queryKey,
      service: _service,
      ...options
    }: {
      queryFn: (service: unknown, signal: AbortSignal) => Promise<unknown>;
      queryKey: unknown[];
      service: unknown;
    }) =>
      useQuery(
        {
          ...options,
          queryFn: ({ signal }) => queryFn({ getYouTubePlaylists }, signal),
          queryKey,
        },
        playlistQueryClient,
      ),
  };
});
vi.mock('@genfeedai/services/external/services.service', () => ({
  ServicesService: class ServicesService {},
}));
vi.mock('@genfeedai/helpers/media/download/download.helper', () => ({
  saveDownloadBlob,
}));
vi.mock('@genfeedai/services/core/notifications.service', () => ({
  NotificationsService: {
    getInstance: () => ({ success: notifySuccess, warning: notifyWarning }),
  },
}));
const post = {
  id: 'post-1',
  groupId: 'group-1',
  ingredients: [],
  targetExecutionState: TargetExecutionState.DRAFT,
} as unknown as IPost;

describe('YouTube publishing settings', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    playlistQueryClient.clear();
    updateTarget.mockResolvedValue({});
    ensureFromPost.mockResolvedValue({ id: 'created-group' });
    getYouTubePlaylists.mockResolvedValue([
      { id: 'PL-demos', itemCount: 6, title: 'Product demos' },
      { id: 'PL-verify', itemCount: 1, title: 'Google verification' },
    ]);
    getCover.mockResolvedValue(new Blob(['jpeg'], { type: 'image/jpeg' }));
    URL.createObjectURL = vi.fn(() => 'blob:cover');
    URL.revokeObjectURL = vi.fn();
    Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
      configurable: true,
      value: vi.fn(),
    });
  });

  it('certifies the upload against the YouTube Terms', () => {
    render(<YouTubePublishingSettings post={post} />);
    expect(
      screen.getByRole('link', { name: 'https://www.youtube.com/t/terms' }),
    ).toHaveAttribute('href', 'https://www.youtube.com/t/terms');
  });

  it('requires an explicit privacy selection', () => {
    render(<YouTubePublishingSettings post={post} />);
    expect(
      screen.getByRole('combobox', { name: 'youtubePrivacy' }),
    ).toHaveTextContent('Choose privacy');
    expect(
      screen.getByRole('button', { name: 'Save YouTube settings' }),
    ).toBeDisabled();
  });

  it('adopts refreshed settings for the same post', async () => {
    const { rerender } = render(<YouTubePublishingSettings post={post} />);
    expect(
      screen.getByRole('combobox', { name: 'youtubePrivacy' }),
    ).toHaveTextContent('Choose privacy');

    rerender(
      <YouTubePublishingSettings
        post={{
          ...post,
          targetSettings: { madeForKids: true, privacyStatus: 'unlisted' },
        }}
      />,
    );

    await waitFor(() =>
      expect(
        screen.getByRole('combobox', { name: 'youtubePrivacy' }),
      ).toHaveTextContent('Unlisted'),
    );
    expect(
      screen.getByRole('checkbox', { name: 'Made for kids' }),
    ).toBeChecked();
  });

  it('preserves edited privacy while adopting refreshed untouched settings', async () => {
    const { rerender } = render(<YouTubePublishingSettings post={post} />);
    fireEvent.click(screen.getByRole('combobox', { name: 'youtubePrivacy' }));
    fireEvent.click(await screen.findByRole('option', { name: 'Private' }));
    rerender(
      <YouTubePublishingSettings
        post={{
          ...post,
          targetSettings: { privacyStatus: 'unlisted', madeForKids: true },
        }}
      />,
    );
    expect(
      screen.getByRole('combobox', { name: 'youtubePrivacy' }),
    ).toHaveTextContent('Private');
    expect(
      screen.getByRole('checkbox', { name: 'Made for kids' }),
    ).toBeChecked();
  });

  it('preserves an edited audience checkbox while adopting refreshed privacy', async () => {
    const { rerender } = render(<YouTubePublishingSettings post={post} />);
    fireEvent.click(screen.getByRole('checkbox', { name: 'Made for kids' }));
    rerender(
      <YouTubePublishingSettings
        post={{
          ...post,
          targetSettings: { privacyStatus: 'unlisted', madeForKids: false },
        }}
      />,
    );
    await waitFor(() =>
      expect(
        screen.getByRole('combobox', { name: 'youtubePrivacy' }),
      ).toHaveTextContent('Unlisted'),
    );
    expect(
      screen.getByRole('checkbox', { name: 'Made for kids' }),
    ).toBeChecked();
  });

  it('reports saved settings separately when refreshing fails', async () => {
    const onSaved = vi.fn().mockRejectedValue(new Error('Refresh unavailable'));
    render(
      <YouTubePublishingSettings
        post={{ ...post, targetSettings: { privacyStatus: 'private' } }}
        onSaved={onSaved}
      />,
    );
    fireEvent.click(
      screen.getByRole('button', { name: 'Save YouTube settings' }),
    );
    await waitFor(() =>
      expect(notifyWarning).toHaveBeenCalledWith(
        'YouTube settings saved, but the view could not refresh. Reload to see the latest settings.',
      ),
    );
    expect(notifySuccess).toHaveBeenCalledWith('YouTube settings saved');
    expect(updateTarget).toHaveBeenCalledOnce();
    expect(screen.queryByText('Refresh unavailable')).not.toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Save YouTube settings' }),
    ).toBeEnabled();
  });

  it('labels the video as AI-generated by default and saves the choice to turn it off', async () => {
    render(
      <YouTubePublishingSettings
        post={{ ...post, targetSettings: { privacyStatus: 'private' } }}
      />,
    );
    const label = screen.getByRole('checkbox', {
      name: 'Label as AI-generated',
    });
    expect(label).toBeChecked();

    fireEvent.click(label);
    fireEvent.click(
      screen.getByRole('button', { name: 'Save YouTube settings' }),
    );
    await waitFor(() => expect(updateTarget).toHaveBeenCalledOnce());
    expect(updateTarget.mock.calls[0]?.[2].settings).toMatchObject({
      aiGenerated: false,
    });
  });

  it('shows a saved opt-out as unchecked', () => {
    render(
      <YouTubePublishingSettings
        post={{
          ...post,
          targetSettings: { aiGenerated: false, privacyStatus: 'private' },
        }}
      />,
    );
    expect(
      screen.getByRole('checkbox', { name: 'Label as AI-generated' }),
    ).not.toBeChecked();
  });

  it('reports a failed save and does not refresh or show success', async () => {
    updateTarget.mockRejectedValueOnce(new Error('Save unavailable'));
    const onSaved = vi.fn();
    render(
      <YouTubePublishingSettings
        post={{ ...post, targetSettings: { privacyStatus: 'private' } }}
        onSaved={onSaved}
      />,
    );
    fireEvent.click(
      screen.getByRole('button', { name: 'Save YouTube settings' }),
    );
    expect(await screen.findByText('Save unavailable')).toHaveAttribute(
      'role',
      'alert',
    );
    expect(onSaved).not.toHaveBeenCalled();
    expect(notifySuccess).not.toHaveBeenCalled();
    expect(notifyWarning).not.toHaveBeenCalled();
  });

  it.each([
    ['Private', PostVisibility.PRIVATE],
    ['Unlisted', PostVisibility.UNLISTED],
    ['Public', PostVisibility.PUBLIC],
  ])(
    'persists %s as both target privacy and audience visibility',
    async (label, visibility) => {
      const onSaved = vi.fn();
      render(<YouTubePublishingSettings post={post} onSaved={onSaved} />);
      fireEvent.click(screen.getByRole('combobox', { name: 'youtubePrivacy' }));
      fireEvent.click(await screen.findByRole('option', { name: label }));
      fireEvent.click(
        screen.getByRole('button', { name: 'Save YouTube settings' }),
      );
      await waitFor(() =>
        expect(updateTarget).toHaveBeenCalledWith('created-group', 'post-1', {
          executionState: TargetExecutionState.DRAFT,
          settings: {
            aiGenerated: true,
            madeForKids: false,
            privacyStatus: visibility,
          },
          visibility,
        }),
      );
      expect(ensureFromPost).toHaveBeenCalledWith('post-1');
      expect(onSaved).toHaveBeenCalledOnce();
    },
  );

  it('creates the release for a legacy draft and preserves other settings', async () => {
    render(
      <YouTubePublishingSettings
        post={{
          ...post,
          groupId: undefined,
          targetSettings: {
            privacyStatus: 'private',
            madeForKids: true,
            playlistId: 'playlist-1',
          },
        }}
      />,
    );
    fireEvent.click(
      screen.getByRole('button', { name: 'Save YouTube settings' }),
    );
    await waitFor(() =>
      expect(updateTarget).toHaveBeenCalledWith(
        'created-group',
        'post-1',
        expect.objectContaining({
          settings: {
            aiGenerated: true,
            privacyStatus: 'private',
            madeForKids: true,
            playlistId: 'playlist-1',
          },
        }),
      ),
    );
    expect(ensureFromPost).toHaveBeenCalledWith('post-1');
  });

  it('shows the narrower audience when both stored values are set', () => {
    render(
      <YouTubePublishingSettings
        post={{
          ...post,
          targetSettings: { privacyStatus: PostVisibility.PUBLIC },
          visibility: PostVisibility.PRIVATE,
        }}
      />,
    );

    expect(
      screen.getByRole('combobox', { name: 'youtubePrivacy' }),
    ).toHaveTextContent('Private');
  });

  it('shows a known canonical audience when provider privacy is absent', () => {
    render(
      <YouTubePublishingSettings
        post={{ ...post, visibility: PostVisibility.UNLISTED }}
      />,
    );

    expect(
      screen.getByRole('combobox', { name: 'youtubePrivacy' }),
    ).toHaveTextContent('Unlisted');
  });

  it('keeps privacy unset when neither stored value is a known audience', () => {
    render(
      <YouTubePublishingSettings
        post={
          {
            ...post,
            targetSettings: { privacyStatus: 'organization' },
            visibility: 'scheduled',
          } as unknown as IPost
        }
      />,
    );

    expect(
      screen.getByRole('combobox', { name: 'youtubePrivacy' }),
    ).toHaveTextContent('Choose privacy');
    expect(
      screen.getByRole('button', { name: 'Save YouTube settings' }),
    ).toBeDisabled();
  });

  describe('cover', () => {
    const postWithVideo = {
      ...post,
      brand: { id: 'brand-1' },
      ingredients: [{ id: 'video-1', category: IngredientCategory.VIDEO }],
    } as unknown as IPost;

    it('asks for a video before a cover can be previewed', () => {
      render(<YouTubePublishingSettings post={post} />);
      expect(
        screen.getByText('Add a video to this post to preview a cover.'),
      ).toBeInTheDocument();
      expect(
        screen.queryByRole('button', { name: 'Preview cover' }),
      ).not.toBeInTheDocument();
    });

    it('renders the cover with the title and frame, and offers it for download', async () => {
      render(<YouTubePublishingSettings post={postWithVideo} />);
      fireEvent.change(screen.getByLabelText('Cover title'), {
        target: { value: '  Ship the studio  ' },
      });
      fireEvent.change(screen.getByLabelText('Cover frame (seconds)'), {
        target: { value: '2.5' },
      });
      fireEvent.click(screen.getByRole('button', { name: 'Preview cover' }));

      expect(await screen.findByAltText('Cover preview')).toBeInTheDocument();
      expect(getCover).toHaveBeenCalledWith(
        'video-1',
        {
          brandId: 'brand-1',
          timeInSeconds: 2.5,
          title: 'Ship the studio',
          width: 1080,
        },
        expect.any(AbortSignal),
      );

      fireEvent.click(screen.getByRole('button', { name: 'Download cover' }));
      expect(saveDownloadBlob).toHaveBeenCalledWith(
        expect.any(Blob),
        'youtube-cover-post-1.jpg',
      );
    });

    it('drops the preview and its download once the title or frame changes', async () => {
      render(<YouTubePublishingSettings post={postWithVideo} />);
      fireEvent.click(screen.getByRole('button', { name: 'Preview cover' }));
      expect(await screen.findByAltText('Cover preview')).toBeInTheDocument();

      fireEvent.change(screen.getByLabelText('Cover title'), {
        target: { value: 'New title' },
      });

      expect(screen.queryByAltText('Cover preview')).not.toBeInTheDocument();
      expect(
        screen.queryByRole('button', { name: 'Download cover' }),
      ).not.toBeInTheDocument();
    });

    it('reports a cover that could not be rendered', async () => {
      getCover.mockRejectedValueOnce(new Error('render failed'));
      render(<YouTubePublishingSettings post={postWithVideo} />);
      fireEvent.click(screen.getByRole('button', { name: 'Preview cover' }));
      expect(
        await screen.findByText('Could not render the cover.'),
      ).toHaveAttribute('role', 'alert');
    });

    it('saves the cover title and frame with the other settings', async () => {
      render(
        <YouTubePublishingSettings
          post={{
            ...postWithVideo,
            targetSettings: { privacyStatus: 'private' },
          }}
        />,
      );
      fireEvent.change(screen.getByLabelText('Cover title'), {
        target: { value: 'Ship the studio' },
      });
      fireEvent.change(screen.getByLabelText('Cover frame (seconds)'), {
        target: { value: '3' },
      });
      fireEvent.click(
        screen.getByRole('button', { name: 'Save YouTube settings' }),
      );

      await waitFor(() =>
        expect(updateTarget).toHaveBeenCalledWith(
          'created-group',
          'post-1',
          expect.objectContaining({
            settings: {
              aiGenerated: true,
              madeForKids: false,
              privacyStatus: 'private',
              thumbnailFrameSeconds: '3',
              thumbnailText: 'Ship the studio',
            },
          }),
        ),
      );
    });
  });

  describe('playlist', () => {
    const connectedPost = {
      ...post,
      brandId: 'brand-1',
      credentialId: 'credential-1',
      targetSettings: { madeForKids: false, privacyStatus: 'unlisted' },
    } as unknown as IPost;

    it('offers the playlists of the post channel and saves the chosen one', async () => {
      render(<YouTubePublishingSettings post={connectedPost} />);

      await waitFor(() =>
        expect(getYouTubePlaylists).toHaveBeenCalledWith(
          'brand-1',
          'credential-1',
          expect.any(AbortSignal),
        ),
      );
      const field = screen.getByRole('combobox', { name: 'youtubePlaylist' });
      await waitFor(() => expect(field).toBeEnabled());
      expect(field).toHaveTextContent('No playlist');

      fireEvent.click(field);
      fireEvent.click(
        await screen.findByRole('option', { name: 'Google verification' }),
      );
      fireEvent.click(
        screen.getByRole('button', { name: 'Save YouTube settings' }),
      );

      await waitFor(() =>
        expect(updateTarget).toHaveBeenCalledWith(
          'created-group',
          'post-1',
          expect.objectContaining({
            settings: expect.objectContaining({ playlistId: 'PL-verify' }),
          }),
        ),
      );
    });

    it('shows the saved playlist and clears it when No playlist is chosen', async () => {
      render(
        <YouTubePublishingSettings
          post={
            {
              ...connectedPost,
              targetSettings: {
                privacyStatus: 'unlisted',
                playlistId: 'PL-demos',
              },
            } as unknown as IPost
          }
        />,
      );
      const field = screen.getByRole('combobox', { name: 'youtubePlaylist' });
      await waitFor(() => expect(field).toHaveTextContent('Product demos'));

      fireEvent.click(field);
      fireEvent.click(
        await screen.findByRole('option', { name: 'No playlist' }),
      );
      fireEvent.click(
        screen.getByRole('button', { name: 'Save YouTube settings' }),
      );

      await waitFor(() => expect(updateTarget).toHaveBeenCalled());
      const settings = updateTarget.mock.calls[0]?.[2]?.settings;
      expect(settings?.playlistId).toBeUndefined();
    });

    it('reads the channel from the brand object when the post has no brand id', async () => {
      render(
        <YouTubePublishingSettings
          post={
            {
              ...connectedPost,
              brand: { id: 'brand-9' },
              brandId: undefined,
            } as unknown as IPost
          }
        />,
      );

      await waitFor(() =>
        expect(getYouTubePlaylists).toHaveBeenCalledWith(
          'brand-9',
          'credential-1',
          expect.any(AbortSignal),
        ),
      );
    });

    it('says so when the channel has no playlists', async () => {
      getYouTubePlaylists.mockResolvedValueOnce([]);
      render(<YouTubePublishingSettings post={connectedPost} />);

      expect(await screen.findByText(/no playlists yet/i)).toBeInTheDocument();
      expect(
        screen.getByRole('combobox', { name: 'youtubePlaylist' }),
      ).toHaveTextContent('No playlist');
    });

    it('keeps the saved choice and offers Try again when YouTube refuses the list', async () => {
      getYouTubePlaylists.mockRejectedValueOnce(new Error('forbidden'));
      render(
        <YouTubePublishingSettings
          post={
            {
              ...connectedPost,
              targetSettings: {
                privacyStatus: 'unlisted',
                playlistId: 'PL-demos',
              },
            } as unknown as IPost
          }
        />,
      );

      expect(
        await screen.findByText(/Could not load your YouTube playlists/),
      ).toBeInTheDocument();
      const field = screen.getByRole('combobox', { name: 'youtubePlaylist' });
      expect(field).toBeDisabled();
      expect(field).toHaveTextContent('Saved playlist (unchanged)');

      fireEvent.click(
        screen.getByRole('button', { name: 'Save YouTube settings' }),
      );
      await waitFor(() => expect(updateTarget).toHaveBeenCalled());
      expect(updateTarget.mock.calls[0]?.[2]?.settings?.playlistId).toBe(
        'PL-demos',
      );

      fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
      await waitFor(() =>
        expect(
          screen.getByRole('combobox', { name: 'youtubePlaylist' }),
        ).toBeEnabled(),
      );
      expect(
        screen.getByRole('combobox', { name: 'youtubePlaylist' }),
      ).toHaveTextContent('Product demos');
    });
  });
});
