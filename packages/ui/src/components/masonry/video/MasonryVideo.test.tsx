import { useIngredientActions } from '@genfeedai/hooks/ui/ingredient/use-ingredient-actions/use-ingredient-actions';
import { act, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import MasonryConfirmBridge from '@ui/masonry/shared/MasonryConfirmBridge';
import IngredientQuickActions from '@ui/quick-actions/actions/IngredientQuickActions';
import type { RefObject } from 'react';
import { describe, expect, it, vi } from 'vitest';

// Mock hooks used by MasonryVideo
vi.mock(
  '@genfeedai/hooks/ui/ingredient/use-ingredient-actions/use-ingredient-actions',
  () => ({
    useIngredientActions: vi.fn(() => ({
      actionStates: {},
      clearUpscaleConfirm: vi.fn(),
      executeUpscale: vi.fn(),
      handlers: {
        handleClone: vi.fn(),
        handleConvertToGif: vi.fn(),
        handleDelete: vi.fn(),
        handleLandscape: vi.fn(),
        handleMarkArchived: vi.fn(),
        handleMirror: vi.fn(),
        handlePortrait: vi.fn(),
        handlePublish: vi.fn(),
        handleReverse: vi.fn(),
        handleSquare: vi.fn(),
        handleUpscale: vi.fn(),
      },
      upscaleConfirmData: null,
    })),
  }),
);

vi.mock(
  '@genfeedai/hooks/ui/ingredient/use-repost-variant/use-repost-variant',
  () => ({
    useRepostVariant: vi.fn(() => ({
      clearRepostVariant: vi.fn(),
      executeRepostVariant: vi.fn(),
      handleRepostVariant: vi.fn(),
      isAwaitingVersions: false,
      repostVariantIngredient: null,
    })),
  }),
);
vi.mock(
  '@genfeedai/hooks/ui/ingredient/use-video-translation/use-video-translation',
  () => ({
    useVideoTranslation: vi.fn(() => ({
      clearTranslate: vi.fn(),
      executeTranslate: vi.fn(),
      handleTranslate: vi.fn(),
      isAwaitingVersions: false,
      translateIngredient: null,
    })),
  }),
);

vi.mock('@genfeedai/hooks/media/video-utils/video.utils', () => ({
  stopAndResetVideo: vi.fn(),
}));

vi.mock('@genfeedai/utils/media/reference.util', () => ({
  resolveIngredientReferenceUrl: vi.fn(() => ''),
}));

// Wrap the real preview hook so a test can see the retry revision it receives.
vi.mock('@genfeedai/hooks/media/use-authorized-media-preview', async (load) => {
  const actual =
    await load<
      typeof import('@genfeedai/hooks/media/use-authorized-media-preview')
    >();
  return { useAuthorizedMediaPreview: vi.fn(actual.useAuthorizedMediaPreview) };
});

vi.mock('@ui/masonry/shared/MasonryBrandLogo', () => ({
  default: () => <div data-testid="brand-logo" />,
}));

vi.mock('@ui/masonry/shared/MasonryConfirmBridge', () => ({
  default: vi.fn(() => null),
}));

vi.mock('@ui/quick-actions/actions/IngredientQuickActions', () => ({
  default: vi.fn(() => <div data-testid="quick-actions" />),
}));

vi.mock('@ui/drag-drop/draggable/DraggableIngredient', () => ({
  default: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

vi.mock('@ui/drag-drop/zone-ingredient/DropZoneIngredient', () => ({
  default: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

vi.mock('@ui/dropdowns/status/DropdownStatus', () => ({
  default: () => <div data-testid="dropdown-status" />,
}));

type VideoPlayerCall = {
  className?: string;
  config?: { preload?: string };
  thumbnail?: string;
  videoRef?: RefObject<HTMLVideoElement | null>;
};
const mockVideoPlayer = vi.fn((_props: VideoPlayerCall) => (
  <div data-testid="video-player" />
));
vi.mock('@ui/display/video-player/VideoPlayer', () => ({
  default: (props: VideoPlayerCall) => mockVideoPlayer(props),
}));

const writeIngredientTransferDataMock = vi.fn();
vi.mock('@ui/drag-drop/shared/ingredient-transfer', () => ({
  writeIngredientTransferData: (...args: unknown[]) =>
    writeIngredientTransferDataMock(...args),
}));

vi.mock('@genfeedai/services/core/environment.service', () => ({
  EnvironmentService: {
    assetsEndpoint: 'https://assets.test.com',
    cdnUrl: 'https://cdn.test.com',
  },
}));

vi.mock('@genfeedai/services/core/logger.service', () => ({
  logger: {
    debug: vi.fn(),
    error: vi.fn(),
  },
}));

vi.mock('@ui/masonry/shared/useMasonryHover', () => ({
  useIngredientDownloadHandler: () => vi.fn(),
}));

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@ui/tests/next-intl.stub');

  return { useTranslations: translateFromCatalog };
});

import { IngredientStatus } from '@genfeedai/contracts';
import type { IVideo } from '@genfeedai/contracts/interfaces';
import { useAuthorizedMediaPreview } from '@genfeedai/hooks/media/use-authorized-media-preview';
import MasonryVideo from '@ui/masonry/video/MasonryVideo';

const mockVideo: IVideo = {
  aspectRatio: 'aspect-[9/16]',
  id: 'vid-123',
  ingredientUrl: 'https://example.com/video.mp4',
  metadata: { height: 1920, width: 1080 },
  references: [],
  status: 'active',
  thumbnailUrl: 'https://example.com/thumb.jpg',
} as unknown as IVideo;

describe('MasonryVideo', () => {
  it('lets the gallery handle archive for its own video', () => {
    const archive = vi.fn();
    render(<MasonryVideo video={mockVideo} onMarkArchived={archive} />);
    const actions = vi.mocked(IngredientQuickActions).mock.calls.at(-1)?.[0];
    actions?.onMarkArchived?.(mockVideo);
    expect(archive).toHaveBeenCalledWith(mockVideo);
  });

  it.each([false, true])(
    'binds controlled pending indicators to this source (matching: %s)',
    (isMatchingSource) => {
      const sourceId = isMatchingSource ? mockVideo.id : 'another-source';
      render(
        <MasonryVideo
          video={mockVideo}
          isSelected
          transformActions={{
            getAvailability: () => ({ isAvailable: true }),
            onUpscale: vi.fn(),
            onExtend: vi.fn(),
            isUpscaling: true,
            isExtending: true,
            upscalingSourceId: sourceId,
            extendingSourceId: sourceId,
          }}
        />,
      );
      const quickActions = vi
        .mocked(IngredientQuickActions)
        .mock.calls.at(-1)?.[0];
      expect(quickActions).toMatchObject({
        isUpscaling: isMatchingSource,
        isExtending: isMatchingSource,
      });
    },
  );

  it('forwards controlled transforms to the workspace owner and suppresses its leaf confirmation', () => {
    const factory = vi.mocked(useIngredientActions).getMockImplementation();
    if (!factory) throw new Error('Missing leaf action fixture');
    const local = factory({});
    vi.mocked(useIngredientActions).mockReturnValueOnce({
      ...local,
      upscaleConfirmData: {
        ingredient: mockVideo,
        cost: 10,
        modelKey: 'fixture-upscaler',
      },
      extendConfirmData: { ingredient: mockVideo, modelOptions: [] },
    });
    const onUpscale = vi.fn();
    const onExtend = vi.fn();
    const transformActions = {
      getAvailability: () => ({ isAvailable: true }),
      onUpscale,
      onExtend,
      isUpscaling: false,
      isExtending: false,
    };
    vi.mocked(IngredientQuickActions).mockImplementationOnce(
      ({ selectedIngredient, onUpscale, onExtend }) => (
        <>
          <button
            type="button"
            onClick={() => {
              if (selectedIngredient) onUpscale?.(selectedIngredient);
            }}
          >
            Shared upscale
          </button>
          <button
            type="button"
            onClick={() => {
              if (selectedIngredient) onExtend?.(selectedIngredient);
            }}
          >
            Shared extend
          </button>
        </>
      ),
    );
    render(
      <MasonryVideo
        video={mockVideo}
        isSelected
        transformActions={transformActions}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Shared upscale' }));
    expect(onUpscale).toHaveBeenCalledWith(mockVideo);
    expect(local.handlers.handleUpscale).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Shared extend' }));
    expect(onExtend).toHaveBeenCalledWith(mockVideo);
    expect(
      vi.mocked(MasonryConfirmBridge).mock.calls.at(-1)?.[0],
    ).toMatchObject({ upscaleConfirmData: null, extendConfirmData: null });
  });

  it('names the keyboard video action without using provider instructions', () => {
    const onClickIngredient = vi.fn();
    render(
      <MasonryVideo
        accessibleLabel="Recorded video intent"
        video={mockVideo}
        onClickIngredient={onClickIngredient}
      />,
    );
    fireEvent.keyDown(
      screen.getByRole('button', { name: 'Recorded video intent' }),
      { key: 'Enter' },
    );
    expect(onClickIngredient).toHaveBeenCalledWith(mockVideo);
  });

  it('reauthorizes its preview when the surface bumps the retry revision', () => {
    const { rerender } = render(<MasonryVideo video={mockVideo} />);
    expect(vi.mocked(useAuthorizedMediaPreview)).toHaveBeenLastCalledWith(
      mockVideo,
      0,
    );
    rerender(<MasonryVideo video={mockVideo} previewRetryRevision={2} />);
    expect(vi.mocked(useAuthorizedMediaPreview)).toHaveBeenLastCalledWith(
      mockVideo,
      2,
    );
  });

  it('should prefer explicit thumbnails for video preview', () => {
    render(<MasonryVideo video={mockVideo} />);

    expect(mockVideoPlayer).toHaveBeenCalled();
    const firstCallProps = mockVideoPlayer.mock.calls[0]?.[0] as {
      thumbnail?: string;
    };
    expect(firstCallProps.thumbnail).toBe('https://example.com/thumb.jpg');
  });

  it('leaves the video unloaded behind its poster until it plays', () => {
    render(<MasonryVideo video={mockVideo} />);

    expect(mockVideoPlayer.mock.calls[0]?.[0]?.config?.preload).toBe('none');
  });

  it('shows the poster instead of a player while the preview grant has no URL', () => {
    const onMediaError = vi.fn();
    mockVideoPlayer.mockClear();

    render(
      <MasonryVideo
        onMediaError={onMediaError}
        video={{ ...mockVideo, ingredientUrl: '' } as unknown as IVideo}
      />,
    );

    expect(mockVideoPlayer).not.toHaveBeenCalled();
    expect(screen.queryByTestId('video-player')).not.toBeInTheDocument();
    expect(onMediaError).not.toHaveBeenCalled();
  });

  it('preloads metadata to show a first frame when no poster exists', () => {
    render(
      <MasonryVideo
        video={{ ...mockVideo, thumbnailUrl: undefined } as unknown as IVideo}
      />,
    );

    expect(mockVideoPlayer.mock.calls[0]?.[0]?.config?.preload).toBe(
      'metadata',
    );
  });

  it('preloads metadata when the only thumbnail is the generic placeholder', () => {
    render(
      <MasonryVideo
        video={
          {
            ...mockVideo,
            thumbnailUrl: 'https://assets.test.com/placeholders/portrait.jpg',
          } as unknown as IVideo
        }
      />,
    );

    expect(mockVideoPlayer.mock.calls[0]?.[0]?.config?.preload).toBe(
      'metadata',
    );
  });

  describe('a tile with no poster of its own (#9669)', () => {
    const placeholder = 'https://assets.test.com/placeholders/portrait.jpg';
    const withoutPoster = {
      ...mockVideo,
      ingredientUrl: '',
      thumbnailUrl: placeholder,
    } as unknown as IVideo;

    it('shows a neutral block, never the generic placeholder picture, while the grant has no URL', () => {
      render(<MasonryVideo video={withoutPoster} />);

      expect(
        screen.getByTestId(`masonry-video-no-poster-${mockVideo.id}`),
      ).toBeInTheDocument();
      expect(screen.queryByRole('img')).toBeNull();
    });

    it('shows a neutral block for a video still processing', () => {
      render(
        <MasonryVideo
          video={
            {
              ...withoutPoster,
              status: IngredientStatus.PROCESSING,
            } as unknown as IVideo
          }
        />,
      );

      expect(
        screen.getByTestId(`masonry-video-no-poster-${mockVideo.id}`),
      ).toBeInTheDocument();
      expect(screen.queryByRole('img')).toBeNull();
    });

    it('does not hand the generic placeholder to the player as its poster', () => {
      mockVideoPlayer.mockClear();

      render(
        <MasonryVideo
          video={
            { ...mockVideo, thumbnailUrl: placeholder } as unknown as IVideo
          }
        />,
      );

      expect(mockVideoPlayer.mock.calls[0]?.[0]?.thumbnail).toBeUndefined();
    });

    it("uses the video's own reference image as the poster while processing", () => {
      render(
        <MasonryVideo
          video={
            {
              ...withoutPoster,
              primaryReferenceUrl: 'https://cdn.test.com/own-reference.jpg',
              status: IngredientStatus.PROCESSING,
            } as unknown as IVideo
          }
        />,
      );

      expect(screen.getByRole('img')).toHaveAttribute(
        'src',
        'https://cdn.test.com/own-reference.jpg',
      );
    });
  });

  it('sizes the tile from the video metadata, not a 16:9 or 9:16 bucket', () => {
    render(
      <MasonryVideo
        video={
          {
            ...mockVideo,
            aspectRatio: 'aspect-[9/16]',
            metadata: { height: 1440, width: 1080 },
          } as unknown as IVideo
        }
      />,
    );

    const media = screen.getByTestId(`masonry-ingredient-${mockVideo.id}`);
    expect(media.style.aspectRatio).toBe('1080 / 1440');
    expect(media.closest('[data-masonry-item]')).not.toHaveClass(
      'aspect-[9/16]',
    );
  });

  it('sizes the tile from top-level width and height when metadata dimensions are absent', () => {
    render(
      <MasonryVideo
        video={
          {
            ...mockVideo,
            height: 720,
            metadata: undefined,
            width: 1280,
          } as unknown as IVideo
        }
      />,
    );

    const media = screen.getByTestId(`masonry-ingredient-${mockVideo.id}`);
    expect(media.style.aspectRatio).toBe('1280 / 720');
  });

  it('should make the embedded video player ignore pointer events so the card remains draggable', () => {
    render(<MasonryVideo video={mockVideo} />);

    const firstCallProps = mockVideoPlayer.mock.calls[0]?.[0] as {
      className?: string;
    };

    expect(firstCallProps.className).toContain('pointer-events-none');
  });

  it('should make the visible video tile draggable and seed transfer data from that surface', () => {
    const { getByTestId } = render(
      <MasonryVideo video={mockVideo} onUpdateParent={vi.fn()} />,
    );

    const tile = getByTestId('masonry-ingredient-vid-123');
    expect(tile).toHaveAttribute('draggable', 'true');

    fireEvent.dragStart(tile, {
      dataTransfer: {
        effectAllowed: 'none',
      },
    });

    expect(writeIngredientTransferDataMock).toHaveBeenCalled();
  });

  it('shows the failure reason and a Retry control for a FAILED asset when onReprompt is provided', () => {
    const onReprompt = vi.fn();

    render(
      <MasonryVideo
        video={{
          ...mockVideo,
          generationError: 'Provider rejected the prompt.',
          status: IngredientStatus.FAILED,
        }}
        onReprompt={onReprompt}
      />,
    );

    const overlay = screen.getByTestId('asset-failure-overlay-vid-123');
    expect(overlay).toHaveTextContent('Provider rejected the prompt.');

    fireEvent.click(screen.getByRole('button', { name: 'Retry generation' }));

    expect(onReprompt).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'vid-123',
        status: IngredientStatus.FAILED,
      }),
    );
  });

  it('renders only the failure reason for a FAILED asset when onReprompt is not provided', () => {
    render(
      <MasonryVideo
        video={{
          ...mockVideo,
          generationError: 'Provider rejected the prompt.',
          status: IngredientStatus.FAILED,
        }}
      />,
    );

    expect(
      screen.getByTestId('asset-failure-reason-vid-123'),
    ).toHaveTextContent('Provider rejected the prompt.');
    expect(
      screen.queryByTestId('asset-failure-overlay-vid-123'),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Retry generation' }),
    ).not.toBeInTheDocument();
  });

  it('renders neither the failure reason nor Retry for a non-failed asset', () => {
    const onReprompt = vi.fn();

    render(<MasonryVideo video={mockVideo} onReprompt={onReprompt} />);

    expect(
      screen.queryByTestId('asset-failure-overlay-vid-123'),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByTestId('asset-failure-reason-vid-123'),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Retry generation' }),
    ).not.toBeInTheDocument();
  });

  it('replaces the player with an expiry notice once the retention sweep deleted the file', () => {
    mockVideoPlayer.mockClear();

    render(
      <MasonryVideo
        video={{ ...mockVideo, storageExpiredAt: '2026-11-21T12:00:00.000Z' }}
      />,
    );

    expect(screen.getByTestId('video-expired-vid-123')).toHaveTextContent(
      'Video expired',
    );
    expect(screen.getByTestId('video-expired-vid-123')).toHaveTextContent(
      '7 days on pay-as-you-go and 30 days on a subscription',
    );
    expect(mockVideoPlayer).not.toHaveBeenCalled();
    // The tile still opens and keeps its actions: only the file is gone.
    expect(screen.getByTestId('quick-actions')).toBeInTheDocument();
  });

  it('keeps the expiry notice above the placeholder behind it', () => {
    render(
      <MasonryVideo
        video={{ ...mockVideo, storageExpiredAt: '2026-11-21T12:00:00.000Z' }}
      />,
    );

    expect(screen.getByTestId('video-expired-vid-123')).toHaveClass('z-10');
  });

  it('reveals the actions of an expired tile on hover, though it mounts no video', () => {
    const { container } = render(
      <MasonryVideo
        video={{ ...mockVideo, storageExpiredAt: '2026-11-21T12:00:00.000Z' }}
      />,
    );
    const tile = container.querySelector('[data-masonry-item]') as HTMLElement;

    expect(tile).toHaveAttribute('data-state', 'idle');
    fireEvent.mouseEnter(tile);

    expect(tile).toHaveAttribute('data-state', 'hovered');
  });

  it('lets a keyboard user play and pause the preview without opening the asset', () => {
    const original = mockVideoPlayer.getMockImplementation();
    mockVideoPlayer.mockImplementation((props) => (
      <video ref={props.videoRef}>
        <track kind="captions" />
      </video>
    ));
    try {
      const open = vi.fn();
      const { container } = render(
        <MasonryVideo video={mockVideo} onClickIngredient={open} />,
      );
      const video = container.querySelector('video');
      if (!video) throw new Error('Missing video preview');
      const setPaused = (paused: boolean) => {
        Object.defineProperty(video, 'paused', {
          value: paused,
          configurable: true,
        });
        video.dispatchEvent(new Event(paused ? 'pause' : 'play'));
      };
      video.play = async () => setPaused(false);
      video.pause = () => setPaused(true);
      const tile = screen.getByTestId(`masonry-ingredient-${mockVideo.id}`);
      act(() => tile.focus());
      const play = screen.getByRole('button', { name: 'Play preview' });
      fireEvent.click(play);
      expect(video.paused).toBe(false);
      fireEvent.click(screen.getByRole('button', { name: 'Pause preview' }));
      expect(video.paused).toBe(true);
      expect(open).not.toHaveBeenCalled();
    } finally {
      if (original) mockVideoPlayer.mockImplementation(original);
    }
  });

  describe('sound toggle', () => {
    it('offers the sound button only while the pointer is over a playable tile', () => {
      const { container } = render(<MasonryVideo video={mockVideo} />);
      const tile = container.querySelector(
        '[data-masonry-item]',
      ) as HTMLElement;

      expect(screen.queryByTestId('video-sound-toggle')).toBeNull();

      fireEvent.mouseEnter(tile);
      expect(
        screen.getByRole('button', { name: 'Turn sound on' }),
      ).toBeInTheDocument();

      fireEvent.mouseLeave(tile);
      expect(screen.queryByTestId('video-sound-toggle')).toBeNull();
    });

    it('reaches the sound button from a named tile with Tab and Enter alone', async () => {
      const user = userEvent.setup();
      const onClickIngredient = vi.fn();
      const stubPlayer = mockVideoPlayer.getMockImplementation();
      // The default stub renders a div; this test needs the real element.
      mockVideoPlayer.mockImplementation((props) => (
        <video ref={props.videoRef}>
          <track kind="captions" />
        </video>
      ));
      try {
        const { container } = render(
          <MasonryVideo
            video={{ ...mockVideo, metadataLabel: 'Harbour at dawn' } as IVideo}
            onClickIngredient={onClickIngredient}
          />,
        );
        const video = container.querySelector('video') as HTMLVideoElement;
        video.muted = true;
        video.play = vi.fn(() => Promise.resolve());

        await user.tab();
        expect(
          screen.getByRole('button', { name: 'Harbour at dawn' }),
        ).toHaveFocus();
        await user.tab();
        await user.tab();
        expect(
          screen.getByRole('button', { name: 'Turn sound on' }),
        ).toHaveFocus();
        await user.keyboard('{Enter}');

        expect(video.muted).toBe(false);
        expect(onClickIngredient).not.toHaveBeenCalled();
      } finally {
        if (stubPlayer) {
          mockVideoPlayer.mockImplementation(stubPlayer);
        }
      }
    });

    it('opens the asset, where the full player has sound, when a finger taps the tile', async () => {
      const user = userEvent.setup();
      const onClickIngredient = vi.fn();
      const video = {
        ...mockVideo,
        metadataLabel: 'Harbour at dawn',
      } as IVideo;
      render(
        <MasonryVideo video={video} onClickIngredient={onClickIngredient} />,
      );

      await user.pointer({
        keys: '[TouchA]',
        target: screen.getByRole('button', { name: 'Harbour at dawn' }),
      });

      expect(onClickIngredient).toHaveBeenCalledExactlyOnceWith(video);
    });

    it('does not open the asset when the sound button is clicked', () => {
      const onClickIngredient = vi.fn();
      const { container } = render(
        <MasonryVideo
          video={mockVideo}
          onClickIngredient={onClickIngredient}
        />,
      );
      fireEvent.mouseEnter(
        container.querySelector('[data-masonry-item]') as HTMLElement,
      );

      fireEvent.click(screen.getByTestId('video-sound-toggle'));

      expect(onClickIngredient).not.toHaveBeenCalled();
    });

    it('keeps sound and position when the pointer re-enters a tile that is playing', () => {
      vi.useFakeTimers();
      const stubPlayer = mockVideoPlayer.getMockImplementation();
      // The default stub renders a div; this test needs the real element.
      mockVideoPlayer.mockImplementation((props) => (
        <video data-testid="video-player" ref={props.videoRef}>
          <track kind="captions" />
        </video>
      ));
      try {
        const { container } = render(<MasonryVideo video={mockVideo} />);
        const tile = container.querySelector(
          '[data-masonry-item]',
        ) as HTMLElement;
        const video = container.querySelector('video') as HTMLVideoElement;
        const play = vi.fn(() => Promise.resolve());
        video.play = play as unknown as HTMLVideoElement['play'];

        fireEvent.mouseEnter(tile);
        vi.advanceTimersByTime(60);
        expect(play).toHaveBeenCalledTimes(1);
        expect(video.muted).toBe(true);

        // Sound on and playing, as after a click on the sound button.
        Object.defineProperty(video, 'paused', {
          configurable: true,
          value: false,
        });
        video.muted = false;
        video.currentTime = 3;

        fireEvent.mouseEnter(tile);
        vi.advanceTimersByTime(60);

        expect(video.muted).toBe(false);
        expect(video.currentTime).toBe(3);
        expect(play).toHaveBeenCalledTimes(1);
      } finally {
        if (stubPlayer) {
          mockVideoPlayer.mockImplementation(stubPlayer);
        }
        vi.useRealTimers();
      }
    });

    it('offers no sound button on an expired tile, which mounts no video', () => {
      const { container } = render(
        <MasonryVideo
          video={{
            ...mockVideo,
            storageExpiredAt: '2026-11-21T12:00:00.000Z',
          }}
        />,
      );

      fireEvent.mouseEnter(
        container.querySelector('[data-masonry-item]') as HTMLElement,
      );

      expect(screen.queryByTestId('video-sound-toggle')).toBeNull();
    });
  });

  it('shows no expiry notice for a video whose file exists', () => {
    render(<MasonryVideo video={mockVideo} />);

    expect(screen.queryByTestId('video-expired-vid-123')).toBeNull();
  });

  // Public galleries and profiles mount none of the app's providers, and the
  // actions hook reads them. A read-only tile must not call it.
  it('never calls the actions hook when actions are disabled', () => {
    vi.mocked(useIngredientActions).mockClear();

    render(<MasonryVideo video={mockVideo} isActionsEnabled={false} />);
    expect(useIngredientActions).not.toHaveBeenCalled();

    render(<MasonryVideo video={mockVideo} />);
    expect(useIngredientActions).toHaveBeenCalled();
  });
});
