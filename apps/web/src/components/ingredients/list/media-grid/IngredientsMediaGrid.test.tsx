import {
  IngredientCategory,
  IngredientOrigin,
  IngredientStatus,
} from '@genfeedai/contracts';
import type { IIngredient } from '@genfeedai/contracts/interfaces';
import { resolveIngredientAspectRatio } from '@genfeedai/utils/media/ingredient-aspect-ratio.util';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import IngredientsMediaGrid, {
  SIDE_PANEL_COLUMN_WIDTH,
} from '@/components/ingredients/list/media-grid/IngredientsMediaGrid';

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@ui/tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});

vi.mock('@genfeedai/hooks/media/use-authorized-media-preview', () => ({
  useAuthorizedMediaPreview: () => null,
}));

vi.mock('@ui/dropdowns/status/DropdownStatus', () => ({
  default: () => <div data-testid="status-dropdown" />,
}));

vi.mock('@/components/ingredients/IngredientReviewActions', () => ({
  default: () => <div data-testid="asset-review-actions" />,
}));

const seenVideos = vi.hoisted(() => [] as unknown[]);

vi.mock('@ui/lazy/masonry/LazyMasonry', () => ({
  LazyMasonryImage: ({
    image,
    isSelected,
    onToggleSelection,
  }: {
    image: { id: string };
    isSelected?: boolean;
    onToggleSelection?: (ingredient: { id: string }) => void;
  }) => (
    <button
      type="button"
      data-selected={String(Boolean(isSelected))}
      data-testid={`image-tile-${image.id}`}
      onClick={() => onToggleSelection?.(image)}
    />
  ),
  LazyMasonryVideo: ({
    isSelected,
    onClickIngredient,
    onOpenFullSize,
    video,
  }: {
    isSelected?: boolean;
    onOpenFullSize?: (ingredient: { id: string }) => void;
    onClickIngredient?: (ingredient: { id: string }) => void;
    video: { id: string };
  }) => {
    seenVideos.push(video);
    return (
      <>
        {onOpenFullSize && (
          <button type="button" onClick={() => onOpenFullSize(video)}>
            Preview video
          </button>
        )}
        <button
          type="button"
          onClick={() => onClickIngredient?.(video)}
          data-selected={String(Boolean(isSelected))}
          data-testid={`video-tile-${video.id}`}
        />
      </>
    );
  },
}));

const baseProps = {
  emptyLabel: 'No assets found',
  isActionsEnabled: true,
  isDragEnabled: false,
  isGeneratingCaptions: false,
  isLoading: false,
  isPortraiting: false,
  items: [],
  onClickIngredient: vi.fn(),
  onConvertToPortrait: vi.fn(),
  onDeleteIngredient: vi.fn(),
  onGenerateCaptions: vi.fn(),
  onMarkArchived: vi.fn(),
  onPublishIngredient: vi.fn(),
  onRefresh: vi.fn(),
  onSeeDetails: vi.fn(),
  onUpdateParent: vi.fn(),
  selectedIds: [],
};

const items = [
  {
    category: IngredientCategory.IMAGE,
    id: 'image-1',
    metadata: { height: 1200, width: 900 },
    metadataLabel: 'Campaign still',
    metadataModelLabel: 'Flux',
    status: IngredientStatus.GENERATED,
  },
  {
    category: IngredientCategory.VIDEO,
    id: 'video-1',
    metadata: { height: 1920, width: 1080 },
    status: IngredientStatus.GENERATED,
  },
] as IIngredient[];

describe('IngredientsMediaGrid', () => {
  beforeAll(() => {
    Object.defineProperty(window, 'innerWidth', {
      configurable: true,
      value: 1280,
      writable: true,
    });
  });

  it('opens the selected video full size without opening the inspector', () => {
    const preview = vi.fn();
    const inspect = vi.fn();
    render(
      <IngredientsMediaGrid
        {...baseProps}
        items={items}
        onClickIngredient={inspect}
        onOpenFullSize={preview}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Preview video' }));
    expect(preview).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'video-1' }),
    );
    expect(inspect).not.toHaveBeenCalled();
  });

  it('renders the empty state label', () => {
    render(<IngredientsMediaGrid {...baseProps} />);

    expect(screen.getByText('No assets found')).toBeInTheDocument();
  });

  it('explains what will appear under the empty state label', () => {
    render(
      <IngredientsMediaGrid
        {...baseProps}
        emptyDescription="Files you upload show up here."
      />,
    );

    expect(
      screen.getByText('Files you upload show up here.'),
    ).toBeInTheDocument();
  });

  it('renders image and video tiles in the shared grid', () => {
    render(<IngredientsMediaGrid {...baseProps} items={items} />);

    expect(screen.getByTestId('image-tile-image-1')).toBeInTheDocument();
    expect(screen.getByTestId('video-tile-video-1')).toBeInTheDocument();
  });

  it('labels uploaded cards with their origin in words, never intercepting a click', () => {
    render(
      <IngredientsMediaGrid
        {...baseProps}
        items={[
          { ...items[0], origin: IngredientOrigin.UPLOADED },
          { ...items[1], origin: IngredientOrigin.GENERATED },
        ]}
      />,
    );

    const uploaded = screen.getByText('Uploaded');
    const caption = uploaded.closest('[data-testid="ingredient-tile-caption"]');
    expect(caption?.parentElement).toContainElement(
      screen.getByTestId('image-tile-image-1'),
    );
    expect(screen.queryByText('Generated')).not.toBeInTheDocument();
    expect(caption).toHaveClass(
      'pointer-events-none',
      'opacity-100',
      '[@media(hover:hover)]:opacity-0',
      '[@media(hover:hover)]:group-hover:opacity-100',
      '[@media(hover:hover)]:group-focus-within:opacity-100',
    );
    expect(caption).not.toHaveClass('opacity-0');
  });

  it('drops the origin label where the page already names the origin', () => {
    render(
      <IngredientsMediaGrid
        {...baseProps}
        isOriginBadgeHidden
        items={[
          { ...items[0], origin: IngredientOrigin.UPLOADED },
          { ...items[1], origin: IngredientOrigin.IMPORTED },
        ]}
      />,
    );

    expect(screen.getByTestId('image-tile-image-1')).toBeInTheDocument();
    expect(screen.queryByText('Uploaded')).not.toBeInTheDocument();
    expect(screen.queryByText('Imported')).not.toBeInTheDocument();
  });

  it('shows each card’s tags above its origin, never intercepting a click', () => {
    render(
      <IngredientsMediaGrid
        {...baseProps}
        items={
          [
            {
              ...items[0],
              origin: IngredientOrigin.UPLOADED,
              tags: [
                { backgroundColor: '#000000', id: 'tag-1', label: 'S1E12' },
                { backgroundColor: '#112233', id: 'tag-2', label: 'Launch' },
              ],
            },
            {
              ...items[1],
              tags: [
                { backgroundColor: '#000000', id: 'tag-3', label: 'Mood' },
              ],
            },
          ] as IIngredient[]
        }
      />,
    );

    const list = screen.getAllByRole('list', { name: 'Tags' })[0];
    expect(list).toHaveClass('pointer-events-none');
    expect(list?.parentElement).toContainElement(
      screen.getByTestId('image-tile-image-1'),
    );
    expect(screen.getByText('S1E12')).toBeInTheDocument();
    expect(screen.getByText('Launch')).toBeInTheDocument();
    expect(screen.getByText('Mood')).toBeInTheDocument();
  });

  it('adds no tag row to an untagged card', () => {
    render(<IngredientsMediaGrid {...baseProps} items={items} />);

    expect(
      screen.queryByRole('list', { name: 'Tags' }),
    ).not.toBeInTheDocument();
  });

  it('adds no label to a legacy card that has no origin yet', () => {
    render(<IngredientsMediaGrid {...baseProps} items={items} />);

    expect(screen.queryByText('Uploaded')).not.toBeInTheDocument();
    expect(screen.queryByText('Generated')).not.toBeInTheDocument();
  });

  it('keeps mixed formats in source order inside the shared masonry', () => {
    const { container } = render(
      <IngredientsMediaGrid {...baseProps} items={items} />,
    );

    const masonry = container.querySelector('[data-masonry-layout="ordered"]');
    expect(masonry).toBeInTheDocument();
    expect(masonry).toHaveStyle({ gap: '8px', width: '100%' });
    const tiles = masonry?.querySelectorAll('[data-masonry-item]');
    expect(tiles).toHaveLength(2);
    expect(tiles?.[0]).toContainElement(
      screen.getByTestId('image-tile-image-1'),
    );
    expect(tiles?.[1]).toContainElement(
      screen.getByTestId('video-tile-video-1'),
    );
  });

  it('uses the same masonry spacing while assets are loading', () => {
    const { container } = render(
      <IngredientsMediaGrid {...baseProps} isLoading />,
    );
    const masonry = container.querySelector('[data-masonry-layout="ordered"]');
    expect(masonry).toHaveStyle({ gap: '8px' });
    expect(masonry?.querySelectorAll('[data-masonry-item]')).toHaveLength(12);
    expect(screen.queryByText('No assets found')).not.toBeInTheDocument();
  });

  it.each([
    { isLoading: false, items },
    { isLoading: true, items: [] },
  ])('narrows its columns for a side panel (loading: $isLoading)', (state) => {
    const { container } = render(
      <IngredientsMediaGrid
        {...baseProps}
        {...state}
        isTimeGroupingEnabled={false}
        minColumnWidth={SIDE_PANEL_COLUMN_WIDTH}
      />,
    );

    const masonry = container.querySelector<HTMLElement>(
      '[data-masonry-layout="ordered"]',
    );
    expect(masonry?.style.gridTemplateColumns).toContain('160px');
  });

  it('reports selection toggles from a tile', () => {
    const onToggleSelection = vi.fn();

    render(
      <IngredientsMediaGrid
        {...baseProps}
        items={items}
        onToggleSelection={onToggleSelection}
      />,
    );

    fireEvent.click(screen.getByTestId('image-tile-image-1'));

    expect(onToggleSelection).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'image-1' }),
    );
  });

  it('docks a chronological group on the pinned section bar', () => {
    render(
      <IngredientsMediaGrid
        {...baseProps}
        items={
          [
            { ...items[0], createdAt: '2026-09-20T12:00:00.000Z' },
            { ...items[1], createdAt: '2026-09-02T12:00:00.000Z' },
          ] as IIngredient[]
        }
      />,
    );

    const heading = screen.getByTestId('ingredient-time-group-heading');

    expect(heading).toHaveTextContent('September 2026 2');
    expect(heading).toHaveClass('bg-background', 'sticky');
    expect(heading.className).not.toContain('backdrop-blur');
    expect(heading.getAttribute('style')).toContain(
      'var(--pinned-topbar-height, 0px)',
    );
  });

  it('pulls only the first group over the page body padding', () => {
    render(
      <IngredientsMediaGrid
        {...baseProps}
        items={
          [
            { ...items[0], createdAt: '2026-09-20T12:00:00.000Z' },
            { ...items[1], createdAt: '2026-08-02T12:00:00.000Z' },
          ] as IIngredient[]
        }
      />,
    );

    const sections = screen
      .getAllByTestId('ingredient-time-group-heading')
      .map((heading) => heading.closest('section'));

    expect(sections).toHaveLength(2);
    expect(sections[0]).toHaveClass('first:-mt-5', 'sm:first:-mt-6');
    expect(sections[1]).toHaveClass('first:-mt-5');
    expect(sections[0]?.parentElement?.firstElementChild).toBe(sections[0]);
    expect(sections[1]?.parentElement?.firstElementChild).not.toBe(sections[1]);
  });

  it('renders loading skeletons while fetching items', () => {
    const { container } = render(
      <IngredientsMediaGrid {...baseProps} isLoading={true} />,
    );

    expect(container.firstChild).toBeInTheDocument();
  });

  describe('audio, voice and text tiles', () => {
    const audioItem = {
      category: IngredientCategory.MUSIC,
      id: 'music-1',
      ingredientUrl: 'https://cdn.genfeed.ai/mock/theme.mp3',
      metadataLabel: 'Opening Theme',
      status: IngredientStatus.GENERATED,
    } as IIngredient;
    const voiceItem = {
      ...audioItem,
      category: IngredientCategory.VOICE,
      id: 'voice-1',
      metadataLabel: 'Narration Take',
    } as IIngredient;
    const textItem = {
      category: IngredientCategory.TEXT,
      id: 'text-1',
      metadataLabel: 'Launch caption',
      status: IngredientStatus.GENERATED,
      text: 'Ship the content, not the slide deck.',
    } as IIngredient;

    it('draws audio and voice as waveform tiles with a type badge', () => {
      render(
        <IngredientsMediaGrid {...baseProps} items={[audioItem, voiceItem]} />,
      );

      expect(
        screen.getByRole('button', { name: 'Play preview for Opening Theme' }),
      ).toBeEnabled();
      expect(
        screen.getByRole('button', { name: 'Play preview for Narration Take' }),
      ).toBeEnabled();
      expect(screen.getByText('Audio')).toBeInTheDocument();
      expect(screen.getByText('Voice')).toBeInTheDocument();
    });

    it('draws a text asset as a snippet card', () => {
      render(<IngredientsMediaGrid {...baseProps} items={[textItem]} />);

      expect(screen.getByText('Launch caption')).toBeInTheDocument();
      expect(
        screen.getByText('Ship the content, not the slide deck.'),
      ).toBeInTheDocument();
    });

    it('selects an audio tile through its toggle', () => {
      const onToggleSelection = vi.fn();
      render(
        <IngredientsMediaGrid
          {...baseProps}
          items={[audioItem]}
          onToggleSelection={onToggleSelection}
        />,
      );

      fireEvent.click(screen.getByRole('button', { name: 'Select asset' }));

      expect(onToggleSelection).toHaveBeenCalledExactlyOnceWith(audioItem);
    });

    it('marks a selected tile as selected', () => {
      const { container } = render(
        <IngredientsMediaGrid
          {...baseProps}
          items={[textItem]}
          onToggleSelection={vi.fn()}
          selectedIds={[textItem.id]}
        />,
      );

      expect(
        container.querySelector('[data-masonry-item][data-selected="true"]'),
      ).not.toBeNull();
      expect(
        screen.getByRole('button', { name: 'Deselect asset' }),
      ).toBeInTheDocument();
    });

    it('opens the inspector from the tile and from its details button, not from the player', () => {
      const onClickIngredient = vi.fn();
      render(
        <IngredientsMediaGrid
          {...baseProps}
          items={[audioItem]}
          onClickIngredient={onClickIngredient}
        />,
      );

      fireEvent.click(
        screen.getByRole('button', { name: 'Play preview for Opening Theme' }),
      );
      expect(onClickIngredient).not.toHaveBeenCalled();

      fireEvent.click(screen.getAllByText('Opening Theme')[0] as HTMLElement);
      expect(onClickIngredient).toHaveBeenCalledExactlyOnceWith(audioItem);

      fireEvent.click(
        screen.getByRole('button', { name: 'Open details for Opening Theme' }),
      );
      expect(onClickIngredient).toHaveBeenCalledTimes(2);
    });

    it('offers retry on a failed audio tile and keeps playback off', () => {
      const failed = {
        ...audioItem,
        generationError: 'Provider rejected the prompt.',
        status: IngredientStatus.FAILED,
      } as IIngredient;
      const onReprompt = vi.fn();
      render(
        <IngredientsMediaGrid
          {...baseProps}
          items={[failed]}
          onReprompt={onReprompt}
        />,
      );

      expect(screen.getByText('Provider rejected the prompt.')).toBeVisible();
      expect(
        screen.getByRole('button', { name: 'Play preview for Opening Theme' }),
      ).toBeDisabled();

      fireEvent.click(screen.getByRole('button', { name: 'Retry generation' }));

      expect(onReprompt).toHaveBeenCalledExactlyOnceWith(failed);
    });

    it('shows the status control and keeps playback off while processing', () => {
      render(
        <IngredientsMediaGrid
          {...baseProps}
          items={[{ ...audioItem, status: IngredientStatus.PROCESSING }]}
        />,
      );

      expect(screen.getByTestId('status-dropdown')).toBeInTheDocument();
      expect(
        screen.getByRole('button', { name: 'Play preview for Opening Theme' }),
      ).toBeDisabled();
    });
  });

  it('memoizes Video model instances across selection updates and reflects selectedIds accurately', () => {
    seenVideos.length = 0;
    const { rerender } = render(
      <IngredientsMediaGrid {...baseProps} items={items} selectedIds={[]} />,
    );

    const firstVideoInstance = seenVideos.at(-1);
    expect(screen.getByTestId('image-tile-image-1')).toHaveAttribute(
      'data-selected',
      'false',
    );
    expect(screen.getByTestId('video-tile-video-1')).toHaveAttribute(
      'data-selected',
      'false',
    );

    rerender(
      <IngredientsMediaGrid
        {...baseProps}
        items={items}
        selectedIds={['video-1']}
      />,
    );

    expect(seenVideos.at(-1)).toBe(firstVideoInstance);
    expect(screen.getByTestId('image-tile-image-1')).toHaveAttribute(
      'data-selected',
      'false',
    );
    expect(screen.getByTestId('video-tile-video-1')).toHaveAttribute(
      'data-selected',
      'true',
    );
  });

  describe('pre-sized masonry tiles from stored aspect ratios', () => {
    it('renders explicit CSS aspect-ratio on image and video tile containers before media loads', () => {
      render(<IngredientsMediaGrid {...baseProps} items={items} />);

      const imageTileWrapper =
        screen.getByTestId('image-tile-image-1').parentElement;
      const videoTileWrapper =
        screen.getByTestId('video-tile-video-1').parentElement;

      expect(imageTileWrapper).toHaveAttribute(
        'data-masonry-aspect-ratio',
        '900 / 1200',
      );
      expect(imageTileWrapper?.style.aspectRatio).toBe('900 / 1200');

      expect(videoTileWrapper).toHaveAttribute(
        'data-masonry-aspect-ratio',
        '1080 / 1920',
      );
      expect(videoTileWrapper?.style.aspectRatio).toBe('1080 / 1920');
    });

    it('resolves top-level width/height and aspectRatio strings and omits invalid or non-visual tiles', () => {
      expect(
        resolveIngredientAspectRatio({
          category: IngredientCategory.IMAGE,
          height: 720,
          id: 'top-level-dims',
          width: 1280,
        } as unknown as IIngredient),
      ).toBe('1280 / 720');

      expect(
        resolveIngredientAspectRatio({
          category: IngredientCategory.VIDEO,
          id: 'ratio-string',
          metadata: { aspectRatio: '16:9' },
        } as unknown as IIngredient),
      ).toBe('16 / 9');

      expect(
        resolveIngredientAspectRatio({
          category: IngredientCategory.IMAGE,
          id: 'zero-dims',
          metadata: { height: 0, width: 1080 },
        } as unknown as IIngredient),
      ).toBeUndefined();

      render(
        <IngredientsMediaGrid
          {...baseProps}
          items={[
            {
              category: IngredientCategory.IMAGE,
              id: 'unsized-image',
              status: IngredientStatus.GENERATED,
            } as IIngredient,
            {
              category: IngredientCategory.TEXT,
              id: 'text-card',
              metadata: { height: 1000, width: 1000 },
              metadataLabel: 'Note',
              status: IngredientStatus.GENERATED,
              text: 'No aspect ratio lock on text cards',
            } as IIngredient,
          ]}
        />,
      );

      const unsizedWrapper = screen.getByTestId(
        'image-tile-unsized-image',
      ).parentElement;
      expect(unsizedWrapper).not.toHaveAttribute('data-masonry-aspect-ratio');
      expect(unsizedWrapper?.style.aspectRatio).toBe('');
    });
  });

  describe('virtualized windowing for large galleries', () => {
    const originalClientWidth = Object.getOwnPropertyDescriptor(
      HTMLElement.prototype,
      'clientWidth',
    );
    const originalGetBoundingClientRect =
      HTMLElement.prototype.getBoundingClientRect;

    afterEach(() => {
      if (originalClientWidth) {
        Object.defineProperty(
          HTMLElement.prototype,
          'clientWidth',
          originalClientWidth,
        );
      } else {
        Reflect.deleteProperty(HTMLElement.prototype, 'clientWidth');
      }
      HTMLElement.prototype.getBoundingClientRect =
        originalGetBoundingClientRect;
      vi.unstubAllGlobals();
    });

    it('resizes around the inspector without repainting unchanged videos or keeping stale actions', () => {
      let width = 1200;
      Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
        configurable: true,
        get() {
          return this.dataset?.masonryLayout ? width : 0;
        },
      });
      vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
        cb(0);
        return 1;
      });
      vi.stubGlobal('cancelAnimationFrame', vi.fn());

      const videos = Array.from({ length: 30 }, (_, index) => ({
        ...items[1],
        id: `clip-${index}`,
      }));
      const { rerender } = render(
        <IngredientsMediaGrid {...baseProps} items={videos} />,
      );
      const neighbor = screen.getByTestId('video-tile-clip-1');
      const frame = neighbor.closest<HTMLElement>('[data-masonry-item]');
      const initialWidth = frame?.style.width;
      seenVideos.length = 0;
      fireEvent.click(screen.getByTestId('video-tile-clip-0'));
      const inspect = vi.fn();
      rerender(
        <IngredientsMediaGrid
          {...baseProps}
          items={videos}
          onClickIngredient={inspect}
          onRefresh={vi.fn()}
          onReviewUpdated={vi.fn()}
        />,
      );
      for (width of [1150, 1000, 850]) {
        act(() => {
          window.dispatchEvent(new Event('resize'));
        });
      }
      expect(frame?.style.width).not.toBe(initialWidth);
      expect(screen.getByTestId('video-tile-clip-1')).toBe(neighbor);
      fireEvent.click(neighbor);
      expect(inspect).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'clip-1' }),
      );
      expect(
        seenVideos.map((video) => (video as IIngredient).id),
      ).not.toContain('clip-1');
    });

    it('mounts only visible plus overscan tiles for 200 ingredients and updates mounted tiles on scroll', () => {
      let scrollY = 0;
      Object.defineProperty(window, 'innerWidth', {
        configurable: true,
        value: 1200,
        writable: true,
      });
      Object.defineProperty(window, 'innerHeight', {
        configurable: true,
        value: 800,
        writable: true,
      });
      vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
        cb(0);
        return 1;
      });
      vi.stubGlobal('cancelAnimationFrame', vi.fn());

      Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
        configurable: true,
        get() {
          return (this as HTMLElement).dataset?.masonryLayout === 'ordered'
            ? 1200
            : 0;
        },
      });
      HTMLElement.prototype.getBoundingClientRect = function () {
        if (this.dataset?.masonryLayout === 'ordered') {
          return {
            bottom: 15_092 - scrollY,
            height: 15_092,
            left: 0,
            right: 1200,
            toJSON: () => ({}),
            top: -scrollY,
            width: 1200,
            x: 0,
            y: -scrollY,
          };
        }
        return {
          bottom: 0,
          height: 0,
          left: 0,
          right: 0,
          toJSON: () => ({}),
          top: 0,
          width: 0,
          x: 0,
          y: 0,
        };
      };

      const largeItems: IIngredient[] = Array.from(
        { length: 200 },
        (_, index) =>
          ({
            category: IngredientCategory.IMAGE,
            id: `img-${index}`,
            metadata: { height: 1000, width: 1000 },
            status: IngredientStatus.GENERATED,
          }) as IIngredient,
      );

      const { container } = render(
        <IngredientsMediaGrid
          {...baseProps}
          isTimeGroupingEnabled={false}
          items={largeItems}
        />,
      );

      const masonry = container.querySelector(
        '[data-masonry-layout="ordered"]',
      ) as HTMLElement;
      expect(masonry).toHaveAttribute('data-masonry-virtualized', 'true');
      expect(masonry.style.height).toBe('15092px');

      const mountedBeforeScroll = masonry.querySelectorAll(
        ':scope > [data-masonry-item]',
      );
      expect(mountedBeforeScroll.length).toBeGreaterThan(0);
      expect(mountedBeforeScroll.length).toBeLessThan(40);
      expect(screen.getByTestId('image-tile-img-0')).toBeInTheDocument();
      expect(
        screen.queryByTestId('image-tile-img-120'),
      ).not.toBeInTheDocument();

      // Scroll down to row 30 (y = 30 * 302 = 9060px -> img-120)
      scrollY = 9060;
      act(() => {
        window.dispatchEvent(new Event('scroll'));
      });

      expect(masonry.style.height).toBe('15092px');
      expect(screen.queryByTestId('image-tile-img-0')).not.toBeInTheDocument();
      expect(screen.getByTestId('image-tile-img-120')).toBeInTheDocument();
    });

    it('mounts zero tiles in an off-screen time-grouped section while preserving its exact packed height', () => {
      Object.defineProperty(window, 'innerWidth', {
        configurable: true,
        value: 1200,
        writable: true,
      });
      Object.defineProperty(window, 'innerHeight', {
        configurable: true,
        value: 800,
        writable: true,
      });
      vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
        cb(0);
        return 1;
      });
      vi.stubGlobal('cancelAnimationFrame', vi.fn());

      Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
        configurable: true,
        get() {
          return (this as HTMLElement).dataset?.masonryLayout === 'ordered'
            ? 1200
            : 0;
        },
      });
      HTMLElement.prototype.getBoundingClientRect = function () {
        if (this.dataset?.masonryLayout === 'ordered') {
          const section = this.closest('section');
          const isSecondSection =
            section !== null && section.previousElementSibling !== null;
          const top = isSecondSection ? 4000 : 0;
          return {
            bottom: top + 3000,
            height: 3000,
            left: 0,
            right: 1200,
            toJSON: () => ({}),
            top,
            width: 1200,
            x: 0,
            y: top,
          };
        }
        return {
          bottom: 0,
          height: 0,
          left: 0,
          right: 0,
          toJSON: () => ({}),
          top: 0,
          width: 0,
          x: 0,
          y: 0,
        };
      };

      const groupedItems: IIngredient[] = [
        ...Array.from(
          { length: 24 },
          (_, index) =>
            ({
              category: IngredientCategory.IMAGE,
              createdAt: '2026-09-20T12:00:00.000Z',
              id: `sep-${index}`,
              metadata: { height: 1000, width: 1000 },
              status: IngredientStatus.GENERATED,
            }) as IIngredient,
        ),
        ...Array.from(
          { length: 12 },
          (_, index) =>
            ({
              category: IngredientCategory.IMAGE,
              createdAt: '2026-08-10T12:00:00.000Z',
              id: `aug-${index}`,
              metadata: { height: 1000, width: 1000 },
              status: IngredientStatus.GENERATED,
            }) as IIngredient,
        ),
      ];

      const { container } = render(
        <IngredientsMediaGrid {...baseProps} items={groupedItems} />,
      );

      const grids = Array.from(
        container.querySelectorAll<HTMLElement>(
          '[data-masonry-layout="ordered"]',
        ),
      );
      expect(grids).toHaveLength(2);
      // First section (top = 0) mounts visible tiles
      expect(
        grids[0].querySelectorAll(':scope > [data-masonry-item]').length,
      ).toBeGreaterThan(0);
      // Second section (top = 4000, well below 800 + 800 overscan) mounts 0 tiles
      // while reserving exact packed height: 3 rows * 294 + 2 * 8 = 898px
      expect(
        grids[1].querySelectorAll(':scope > [data-masonry-item]'),
      ).toHaveLength(0);
      expect(grids[1].style.height).toBe('898px');
    });
  });
});
