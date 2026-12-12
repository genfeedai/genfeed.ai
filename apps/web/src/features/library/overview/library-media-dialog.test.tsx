import { IngredientCategory, IngredientStatus } from '@genfeedai/contracts';
import type { IIngredient } from '@genfeedai/contracts/interfaces';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import LibraryMediaDialog from './library-media-dialog';

vi.mock('next-intl', async () => ({
  useTranslations: (await import('@app-tests/next-intl.stub'))
    .translateFromCatalog,
}));
const actions = vi.hoisted(() => ({
  handleDownload: vi.fn(),
  handleShare: vi.fn(),
}));
vi.mock(
  '@genfeedai/hooks/ui/ingredient/use-ingredient-actions/use-ingredient-actions',
  () => ({
    useIngredientActions: () => ({
      handlers: actions,
      loadingStates: { isDownloading: false },
    }),
  }),
);
vi.mock('@ui/quick-actions/actions/IngredientQuickActions', () => ({
  default: ({
    onDownload,
    onShare,
    selectedIngredient,
  }: {
    onDownload: (item: IIngredient) => void;
    onShare: (item: IIngredient) => void;
    selectedIngredient: IIngredient;
  }) => (
    <div data-testid="ingredient-quick-actions">
      <button type="button" onClick={() => onDownload(selectedIngredient)}>
        Download
      </button>
      <button type="button" onClick={() => onShare(selectedIngredient)}>
        Copy link
      </button>
    </div>
  ),
}));
vi.mock('@ui/layouts/lightbox/LightboxMedia', () => ({
  LightboxSlide: ({
    item,
    isVideo,
  }: {
    item: IIngredient;
    isVideo: boolean;
  }) =>
    isVideo ? (
      <video data-testid="video" controls aria-label={item.metadataLabel}>
        <track kind="captions" />
      </video>
    ) : (
      <img alt={item.metadataLabel} />
    ),
  LightboxThumbnail: () => <span />,
}));
const items = [
  {
    id: 'one',
    metadataLabel: 'Portrait',
    category: IngredientCategory.IMAGE,
    width: 1080,
    height: 1920,
    promptText: 'Evening portrait',
    status: IngredientStatus.GENERATED,
  },
  {
    id: 'two',
    metadataLabel: 'Campaign clip',
    category: IngredientCategory.VIDEO,
  },
] as IIngredient[];

beforeEach(() => {
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
});
afterAll(() => {
  vi.restoreAllMocks();
});

describe('LibraryMediaDialog', () => {
  it('keeps bounded media, context and functional actions together', async () => {
    const user = userEvent.setup();
    render(
      <LibraryMediaDialog
        items={items}
        startIndex={0}
        open
        onClose={vi.fn()}
      />,
    );
    expect(screen.getByRole('dialog')).toHaveAccessibleName('Portrait');
    expect(screen.getByText('Evening portrait')).toBeVisible();
    // Context comes from the inspector's shared blocks, not one-off markup.
    expect(screen.getByRole('region', { name: 'Prompt' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Copy prompt' })).toBeVisible();
    expect(screen.getByText('Unsorted')).toBeVisible();
    expect(screen.getByText('1080 × 1920')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Previous' })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Download' }));
    expect(actions.handleDownload).toHaveBeenCalledWith(items[0]);
    await user.click(screen.getByRole('button', { name: 'Copy link' }));
    expect(actions.handleShare).toHaveBeenCalledWith(items[0]);
    await user.click(screen.getByRole('button', { name: 'Next' }));
    expect(screen.getByTestId('video')).toHaveAttribute('controls');
    expect(screen.getByRole('dialog')).toHaveAccessibleName('Campaign clip');
    expect(screen.getByRole('button', { name: 'Next' })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Preview Portrait' }));
    expect(screen.getByRole('img', { name: 'Portrait' })).toBeVisible();
  });

  it('closes on Escape, returns focus and removes playback', async () => {
    const user = userEvent.setup();
    const opener = document.createElement('button');
    document.body.append(opener);
    opener.focus();
    const onClose = vi.fn();
    const { rerender } = render(
      <LibraryMediaDialog
        items={items}
        startIndex={1}
        open
        onClose={onClose}
      />,
    );
    await user.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalled();
    rerender(
      <LibraryMediaDialog
        items={items}
        startIndex={1}
        open={false}
        onClose={onClose}
      />,
    );
    expect(screen.queryByTestId('video')).not.toBeInTheDocument();
    await waitFor(() => expect(opener).toHaveFocus());
    opener.remove();
  });

  it('transfers the inspector playhead and returns it paused after closing', async () => {
    const source = document.createElement('div');
    source.dataset.libraryMediaId = 'two';
    const original = document.createElement('video');
    original.currentTime = 8;
    const pause = vi.spyOn(original, 'pause').mockImplementation(() => {});
    source.append(original);
    document.body.append(source);
    const { rerender } = render(
      <LibraryMediaDialog
        items={items}
        startIndex={1}
        open
        onClose={vi.fn()}
      />,
    );
    expect(pause).toHaveBeenCalled();
    const preview = screen.getByTestId('video') as HTMLVideoElement;
    fireEvent.timeUpdate(preview);
    fireEvent.loadedMetadata(preview);
    expect(preview.currentTime).toBe(8);
    preview.currentTime = 15;
    fireEvent.timeUpdate(preview);
    rerender(
      <LibraryMediaDialog
        items={items}
        startIndex={1}
        open={false}
        onClose={vi.fn()}
      />,
    );
    expect(original.currentTime).toBe(15);
    source.remove();
  });

  it('navigates with arrow keys in the thumbnail strip', async () => {
    const user = userEvent.setup();
    render(
      <LibraryMediaDialog
        items={items}
        startIndex={0}
        open
        onClose={vi.fn()}
      />,
    );
    screen.getByRole('button', { name: 'Preview Portrait' }).focus();
    await user.keyboard('{ArrowRight}');
    expect(
      screen.getByRole('button', { name: 'Preview Campaign clip' }),
    ).toHaveFocus();
    expect(screen.getByRole('dialog')).toHaveAccessibleName('Campaign clip');
  });

  it('remembers the video position when navigating thumbnails', async () => {
    const user = userEvent.setup();
    render(
      <LibraryMediaDialog
        items={items}
        startIndex={1}
        open
        onClose={vi.fn()}
      />,
    );
    const video = screen.getByTestId('video') as HTMLVideoElement;
    fireEvent.loadedMetadata(video);
    video.currentTime = 12;
    const pause = vi.spyOn(video, 'pause');
    await user.click(screen.getByRole('button', { name: 'Previous' }));
    expect(pause).toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Next' }));
    const restored = screen.getByTestId('video') as HTMLVideoElement;
    fireEvent.loadedMetadata(restored);
    expect(restored.currentTime).toBe(12);
  });
});
