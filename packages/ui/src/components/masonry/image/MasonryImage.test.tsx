import { useIngredientActions } from '@genfeedai/hooks/ui/ingredient/use-ingredient-actions/use-ingredient-actions';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import MasonryConfirmBridge from '@ui/masonry/shared/MasonryConfirmBridge';
import IngredientQuickActions from '@ui/quick-actions/actions/IngredientQuickActions';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@genfeedai/contexts/user/brand-context/brand-context', () => ({
  useBrand: vi.fn(() => ({
    selectedBrand: { isFleetEnabled: false },
    settings: { isFleetNsfwVisible: false },
  })),
}));

// Mock hooks used by MasonryImage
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
        handleMirror: vi.fn(),
        handlePortrait: vi.fn(),
        handlePublish: vi.fn(),
        handleReverse: vi.fn(),
        handleSetAsBanner: vi.fn(),
        handleSetAsLogo: vi.fn(),
        handleSquare: vi.fn(),
        handleUpscale: vi.fn(),
      },
      upscaleConfirmData: null,
    })),
  }),
);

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

vi.mock('@ui/masonry/shared/useMasonryHover', () => ({
  useIngredientDownloadHandler: vi.fn(() => vi.fn()),
  useMasonryHover: vi.fn(() => ({
    handleMouseEnter: vi.fn(),
    handleMouseLeave: vi.fn(),
    handleQuickActionsMouseEnter: vi.fn(),
    handleQuickActionsMouseLeave: vi.fn(),
    isHovered: false,
    showActions: true,
  })),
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

vi.mock('@genfeedai/services/core/environment.service', () => ({
  EnvironmentService: {
    assetsEndpoint: 'https://assets.test.com',
  },
}));

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@ui/tests/next-intl.stub');

  return { useTranslations: translateFromCatalog };
});

import { useBrand } from '@genfeedai/contexts/user/brand-context/brand-context';
import { IngredientStatus } from '@genfeedai/contracts';
import type { IImage } from '@genfeedai/contracts/interfaces';
import {
  createIngredientFixture,
  createMetadataFixture,
} from '@genfeedai/helpers/testing/entity-fixtures';
import { useAuthorizedMediaPreview } from '@genfeedai/hooks/media/use-authorized-media-preview';
import MasonryImage from '@ui/masonry/image/MasonryImage';

const defaultBrandContext = {
  selectedBrand: { isFleetEnabled: false },
  settings: { isFleetNsfwVisible: false },
} as ReturnType<typeof useBrand>;

const mockImage: IImage = createIngredientFixture({
  id: 'img-123',
  ingredientUrl: 'https://example.com/image.png',
  metadata: createMetadataFixture({ height: 1920, width: 1080 }),
  promptText: 'A test image',
});

describe('MasonryImage', () => {
  it.each([false, true])(
    'binds controlled pending indicators to this source (matching: %s)',
    (isMatchingSource) => {
      const sourceId = isMatchingSource ? mockImage.id : 'another-source';
      render(
        <MasonryImage
          image={mockImage}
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
        isExtending: false,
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
        ingredient: mockImage,
        cost: 10,
        modelKey: 'fixture-upscaler',
      },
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
      ({ selectedIngredient, onUpscale }) => (
        <>
          <button
            type="button"
            onClick={() => {
              if (selectedIngredient) onUpscale?.(selectedIngredient);
            }}
          >
            Shared upscale
          </button>
        </>
      ),
    );
    render(
      <MasonryImage
        image={mockImage}
        isSelected
        transformActions={transformActions}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Shared upscale' }));
    expect(onUpscale).toHaveBeenCalledWith(mockImage);
    expect(local.handlers.handleUpscale).not.toHaveBeenCalled();
    expect(
      vi.mocked(MasonryConfirmBridge).mock.calls.at(-1)?.[0],
    ).toMatchObject({ upscaleConfirmData: null });
  });

  it('uses the surface asset name for the image and its keyboard action', () => {
    render(
      <MasonryImage accessibleLabel="Recorded user intent" image={mockImage} />,
    );
    expect(
      screen.getByRole('img', { name: 'Recorded user intent' }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Recorded user intent' }),
    ).toBeInTheDocument();
    expect(mockImage.promptText).toBe('A test image');
  });

  beforeEach(() => {
    vi.mocked(useBrand).mockReturnValue(defaultBrandContext);
  });

  it('reauthorizes its preview when the surface bumps the retry revision', () => {
    const { rerender } = render(<MasonryImage image={mockImage} />);
    expect(vi.mocked(useAuthorizedMediaPreview)).toHaveBeenLastCalledWith(
      mockImage,
      0,
    );
    rerender(<MasonryImage image={mockImage} previewRetryRevision={2} />);
    expect(vi.mocked(useAuthorizedMediaPreview)).toHaveBeenLastCalledWith(
      mockImage,
      2,
    );
  });

  it('should render without crashing', () => {
    const { container } = render(<MasonryImage image={mockImage} />);
    expect(container.firstChild).toBeInTheDocument();
  });

  it('should handle user interactions correctly', () => {
    const { container } = render(<MasonryImage image={mockImage} />);
    expect(container.firstChild).toBeInTheDocument();
  });

  it('should apply correct styles and classes', () => {
    render(<MasonryImage image={mockImage} />);

    expect(screen.getByRole('button')).toHaveClass('rounded-card');
  });

  it('uses the loaded image dimensions instead of stale square metadata', () => {
    const { container } = render(
      <MasonryImage
        image={{
          ...mockImage,
          metadata: createMetadataFixture({ height: 1080, width: 1080 }),
        }}
      />,
    );
    const image = screen.getByRole('img');
    Object.defineProperties(image, {
      naturalHeight: { configurable: true, value: 900 },
      naturalWidth: { configurable: true, value: 1600 },
    });

    fireEvent.load(image);

    expect(container.querySelector('[data-masonry-item="true"]')).toHaveStyle({
      aspectRatio: '1600 / 900',
    });
  });

  it('keeps square mode authoritative after the image loads', () => {
    const { container } = render(<MasonryImage image={mockImage} isSquare />);
    const image = screen.getByRole('img');
    Object.defineProperties(image, {
      naturalHeight: { configurable: true, value: 900 },
      naturalWidth: { configurable: true, value: 1600 },
    });

    fireEvent.load(image);

    const masonryItem = container.querySelector('[data-masonry-item="true"]');
    expect(masonryItem).toHaveClass('aspect-square');
    expect(masonryItem).not.toHaveStyle({ aspectRatio: '1600 / 900' });
  });

  it('supports space key activation for keyboard users', async () => {
    const user = userEvent.setup();
    const handleClickIngredient = vi.fn();

    render(
      <MasonryImage
        image={mockImage}
        onClickIngredient={handleClickIngredient}
      />,
    );

    const trigger = screen.getByRole('button');
    trigger.focus();
    await user.keyboard(' ');

    expect(handleClickIngredient).toHaveBeenCalledWith(mockImage);
  });

  it('zooms and tilts a loaded image inside the tile on hover, honoring reduced motion', () => {
    render(<MasonryImage image={mockImage} />);

    const image = screen.getByRole('img');
    fireEvent.load(image);

    expect(image).toHaveAttribute('data-motion', 'allow');
    expect(image).toHaveClass(
      'motion-safe:group-hover/tile:scale-[1.08]',
      'motion-safe:group-hover/tile:-rotate-[1.5deg]',
    );
  });

  it('does not zoom a sensitive fleet asset on hover', () => {
    vi.mocked(useBrand).mockReturnValue({
      selectedBrand: { isFleetEnabled: true },
      settings: { isFleetNsfwVisible: false },
    } as ReturnType<typeof useBrand>);

    render(
      <MasonryImage
        image={{
          ...mockImage,
          contentRating: 'nsfw',
          personaSlug: 'test-character',
        }}
      />,
    );

    expect(screen.getByRole('img')).not.toHaveClass(
      'motion-safe:group-hover/tile:scale-[1.08]',
    );
  });

  it('blurs sensitive fleet assets when NSFW visibility is disabled', () => {
    vi.mocked(useBrand).mockReturnValue({
      selectedBrand: { isFleetEnabled: true },
      settings: { isFleetNsfwVisible: false },
    } as ReturnType<typeof useBrand>);

    render(
      <MasonryImage
        image={{
          ...mockImage,
          contentRating: 'nsfw',
          personaSlug: 'test-character',
        }}
      />,
    );

    expect(screen.getByText('Sensitive fleet asset')).toBeInTheDocument();
    expect(screen.getByRole('img')).toHaveClass('blur-sm');
  });

  it('prevents opening locked fleet assets', () => {
    vi.mocked(useBrand).mockReturnValue({
      selectedBrand: { isFleetEnabled: true },
      settings: { isFleetNsfwVisible: false },
    } as ReturnType<typeof useBrand>);

    const handleClickIngredient = vi.fn();

    render(
      <MasonryImage
        image={{
          ...mockImage,
          contentRating: 'nsfw',
          personaSlug: 'test-character',
        }}
        onClickIngredient={handleClickIngredient}
      />,
    );

    fireEvent.click(screen.getByRole('button'));

    expect(handleClickIngredient).not.toHaveBeenCalled();
  });

  it('keeps broken remote assets in an explicit fallback state', () => {
    render(<MasonryImage image={mockImage} />);

    fireEvent.error(screen.getByRole('img'));

    expect(screen.getByTestId('masonry-ingredient-img-123')).toHaveAttribute(
      'data-asset-media-state',
      'fallback',
    );
    expect(
      screen.getByTestId('asset-media-fallback-img-123'),
    ).toHaveTextContent('Preview unavailable');
    expect(screen.getByTestId('asset-media-fallback-img-123')).toHaveClass(
      'bg-muted/90',
    );
    expect(screen.getByRole('img')).toHaveAttribute(
      'src',
      'https://assets.test.com/placeholders/portrait.jpg',
    );

    fireEvent.load(screen.getByRole('img'));

    expect(screen.getByTestId('masonry-ingredient-img-123')).toHaveAttribute(
      'data-asset-media-state',
      'fallback',
    );
  });

  it('marks missing asset urls as fallback previews', () => {
    render(<MasonryImage image={{ ...mockImage, ingredientUrl: undefined }} />);

    expect(screen.getByTestId('masonry-ingredient-img-123')).toHaveAttribute(
      'data-asset-media-state',
      'fallback',
    );
    expect(
      screen.getByTestId('asset-media-fallback-img-123'),
    ).toBeInTheDocument();
    expect(screen.getByRole('img')).toHaveAttribute(
      'src',
      'https://assets.test.com/placeholders/portrait.jpg',
    );
  });

  it('notifies a parent surface when the real image fails', () => {
    const onMediaError = vi.fn();

    render(<MasonryImage image={mockImage} onMediaError={onMediaError} />);
    fireEvent.error(screen.getByRole('img'));

    expect(onMediaError).toHaveBeenCalledOnce();
  });

  it('keeps processing assets in a processing state, not a fallback', () => {
    render(
      <MasonryImage
        image={{
          ...mockImage,
          ingredientUrl: undefined,
          status: IngredientStatus.PROCESSING,
        }}
      />,
    );

    expect(screen.getByTestId('masonry-ingredient-img-123')).toHaveAttribute(
      'data-asset-media-state',
      'processing',
    );
    expect(
      screen.queryByTestId('asset-media-fallback-img-123'),
    ).not.toBeInTheDocument();
  });

  it('reports a genuine asset load but not the post-error placeholder load', () => {
    const handleImageLoad = vi.fn();

    render(<MasonryImage image={mockImage} onImageLoad={handleImageLoad} />);

    // A genuine load of the real asset is reported once.
    fireEvent.load(screen.getByRole('img'));
    expect(handleImageLoad).toHaveBeenCalledTimes(1);

    // The real image then errors, swapping src to the placeholder.
    fireEvent.error(screen.getByRole('img'));
    // The placeholder finishing its load must NOT be reported as a success.
    fireEvent.load(screen.getByRole('img'));
    expect(handleImageLoad).toHaveBeenCalledTimes(1);
  });

  it('shows the failure reason and a Retry control for a FAILED asset when onReprompt is provided', () => {
    const onReprompt = vi.fn();

    render(
      <MasonryImage
        image={{
          ...mockImage,
          generationError: 'Provider rejected the prompt.',
          status: IngredientStatus.FAILED,
        }}
        onReprompt={onReprompt}
      />,
    );

    const overlay = screen.getByTestId('asset-failure-overlay-img-123');
    expect(overlay).toHaveTextContent('Provider rejected the prompt.');

    fireEvent.click(screen.getByRole('button', { name: 'Retry generation' }));

    expect(onReprompt).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'img-123',
        status: IngredientStatus.FAILED,
      }),
    );
  });

  it('renders only the failure reason for a FAILED asset when onReprompt is not provided', () => {
    render(
      <MasonryImage
        image={{
          ...mockImage,
          generationError: 'Provider rejected the prompt.',
          status: IngredientStatus.FAILED,
        }}
      />,
    );

    expect(
      screen.getByTestId('asset-failure-reason-img-123'),
    ).toHaveTextContent('Provider rejected the prompt.');
    expect(
      screen.queryByTestId('asset-failure-overlay-img-123'),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Retry generation' }),
    ).not.toBeInTheDocument();
  });

  it('renders neither the failure reason nor Retry for a non-failed asset', () => {
    const onReprompt = vi.fn();

    render(<MasonryImage image={mockImage} onReprompt={onReprompt} />);

    expect(
      screen.queryByTestId('asset-failure-overlay-img-123'),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByTestId('asset-failure-reason-img-123'),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Retry generation' }),
    ).not.toBeInTheDocument();
  });

  // Public galleries and profiles mount none of the app's providers, and the
  // actions hook reads them. A read-only tile must not call it.
  it('never calls the actions hook when actions are disabled', () => {
    vi.mocked(useIngredientActions).mockClear();

    render(<MasonryImage image={mockImage} isActionsEnabled={false} />);
    expect(useIngredientActions).not.toHaveBeenCalled();

    render(<MasonryImage image={mockImage} />);
    expect(useIngredientActions).toHaveBeenCalled();
  });

  describe('thumbnailUrl preview with full-res fallback', () => {
    it('renders thumbnailUrl for the grid tile while preserving full-res url for click/lightbox and quick actions', async () => {
      const user = userEvent.setup();
      const onClickIngredient = vi.fn();
      const imageWithThumb: IImage = {
        ...mockImage,
        ingredientUrl: 'https://cdn.example.com/images/full-4k.png',
        thumbnailUrl: 'https://cdn.example.com/images/full-4k-thumb.webp',
      };

      render(
        <MasonryImage
          image={imageWithThumb}
          onClickIngredient={onClickIngredient}
        />,
      );

      expect(screen.getByRole('img')).toHaveAttribute(
        'src',
        'https://cdn.example.com/images/full-4k-thumb.webp',
      );

      const quickActionsProps = vi
        .mocked(IngredientQuickActions)
        .mock.calls.at(-1)?.[0];
      expect(quickActionsProps?.selectedIngredient.ingredientUrl).toBe(
        'https://cdn.example.com/images/full-4k.png',
      );

      await user.click(screen.getByTestId('masonry-ingredient-img-123'));
      expect(onClickIngredient).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 'img-123',
          ingredientUrl: 'https://cdn.example.com/images/full-4k.png',
        }),
      );
    });

    it('falls back seamlessly to full-res url when thumbnailUrl errors, and only reports media error if full-res also fails', () => {
      const onMediaError = vi.fn();
      const imageWithThumb: IImage = {
        ...mockImage,
        ingredientUrl: 'https://cdn.example.com/images/full-4k.png',
        thumbnailUrl: 'https://cdn.example.com/images/full-4k-thumb.webp',
      };

      render(
        <MasonryImage image={imageWithThumb} onMediaError={onMediaError} />,
      );

      expect(screen.getByRole('img')).toHaveAttribute(
        'src',
        'https://cdn.example.com/images/full-4k-thumb.webp',
      );

      // Thumbnail fails -> falls back to full-res without error state
      fireEvent.error(screen.getByRole('img'));
      expect(screen.getByRole('img')).toHaveAttribute(
        'src',
        'https://cdn.example.com/images/full-4k.png',
      );
      expect(onMediaError).not.toHaveBeenCalled();
      expect(
        screen.queryByTestId('asset-media-fallback-img-123'),
      ).not.toBeInTheDocument();

      // Full-res also fails -> fallback placeholder and parent notified
      fireEvent.error(screen.getByRole('img'));
      expect(onMediaError).toHaveBeenCalledOnce();
      expect(
        screen.getByTestId('asset-media-fallback-img-123'),
      ).toBeInTheDocument();
    });

    it('uses signed mediaDelivery.thumbnailUrl when ready and never bypasses a pending grant', () => {
      const readyImage: IImage = {
        ...mockImage,
        ingredientUrl: 'https://cdn.example.com/unsigned.png',
        mediaDelivery: {
          expiresAt: null,
          id: 'img-123',
          purpose: 'preview',
          state: 'READY',
          thumbnailUrl:
            'https://cdn.example.com/signed-thumb.webp?Signature=thumb',
          url: 'https://cdn.example.com/signed-full.png?Signature=full',
        },
      };
      vi.mocked(useAuthorizedMediaPreview).mockReturnValueOnce(
        readyImage.mediaDelivery ?? null,
      );

      const { rerender } = render(<MasonryImage image={readyImage} />);
      expect(screen.getByRole('img')).toHaveAttribute(
        'src',
        'https://cdn.example.com/signed-thumb.webp?Signature=thumb',
      );

      const pendingImage: IImage = {
        ...mockImage,
        thumbnailUrl: 'https://cdn.example.com/unsigned-thumb.webp',
        mediaDelivery: {
          expiresAt: null,
          id: 'img-123',
          purpose: 'preview',
          state: 'PENDING',
          url: null,
        },
      };
      vi.mocked(useAuthorizedMediaPreview).mockReturnValueOnce(
        pendingImage.mediaDelivery ?? null,
      );
      rerender(<MasonryImage image={pendingImage} />);
      expect(screen.getByRole('img')).toHaveAttribute(
        'src',
        'https://assets.test.com/placeholders/portrait.jpg',
      );
    });
  });
});
