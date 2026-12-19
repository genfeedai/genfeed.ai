import {
  IngredientCategory,
  IngredientOrigin,
  IngredientStatus,
} from '@genfeedai/contracts';
import { LIBRARY_ASSETS_REFRESH_EVENT } from '@genfeedai/contracts/constants';
import type { IIngredient } from '@genfeedai/contracts/interfaces';
import { EnvironmentService } from '@genfeedai/services/core/environment.service';
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import LibraryMediaDialog from '@/features/library/overview/library-media-dialog';
import IngredientInspectorRail from './IngredientInspectorRail';

vi.mock('@genfeedai/hooks/media/use-authorized-media-preview', () => ({
  useAuthorizedMediaPreview: (ingredient: IIngredient) =>
    ingredient.mediaDelivery ?? null,
}));

const openPostBatchModal = vi.fn();
const handleDownload = vi.fn();
const handleShare = vi.fn();
const handleDelete = vi.fn();
const handleRestore = vi.fn();
let finishDelete: ((ingredient: IIngredient) => void) | undefined;
let finishRestore: ((ingredient: IIngredient) => void) | undefined;
const push = vi.fn();

vi.mock(
  '@genfeedai/contexts/providers/global-modals/global-modals.hooks',
  () => ({
    usePostModal: () => ({ openPostBatchModal }),
  }),
);

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push }),
}));

vi.mock('@genfeedai/hooks/navigation/use-org-url', () => ({
  useOrgUrl: () => ({ href: (path: string) => `/acme/brand${path}` }),
}));

vi.mock(
  '@genfeedai/hooks/ui/ingredient/use-ingredient-actions/use-ingredient-actions',
  () => ({
    useIngredientActions: ({
      onDeleted,
      onPublishIngredient,
      onRestored,
    }: {
      onDeleted?: (ingredient: IIngredient) => void;
      onRestored?: (ingredient: IIngredient) => void;
      onPublishIngredient: (ingredient: IIngredient) => void;
    }) => {
      finishDelete = onDeleted;
      finishRestore = onRestored;
      return {
        handlers: {
          handleDelete,
          handleDownload,
          handlePublish: (ingredient: IIngredient) =>
            onPublishIngredient(ingredient),
          handleRestore,
          handleShare,
        },
        loadingStates: {
          isDeleting: false,
          isDownloading: false,
          isPublishing: false,
        },
      };
    },
  }),
);

vi.mock('@ui/quick-actions/actions/IngredientQuickActions', () => ({
  default: ({
    onDelete,
    onDownload,
    onPublish,
    onRestore,
    onSeeDetails,
    onShare,
    onUsePrompt,
    selectedIngredient,
  }: {
    onDelete?: (ingredient: IIngredient) => void;
    onDownload?: (ingredient: IIngredient) => Promise<undefined>;
    onPublish?: (ingredient: IIngredient, platform: string) => void;
    onRestore?: (ingredient: IIngredient) => void;
    onSeeDetails?: (ingredient: IIngredient) => void;
    onShare?: (ingredient: IIngredient) => void;
    onUsePrompt?: (ingredient: IIngredient) => void;
    selectedIngredient: IIngredient;
  }) => (
    <div>
      <input
        aria-label="delete-action"
        disabled={!onDelete}
        onClick={() => onDelete?.(selectedIngredient)}
        type="checkbox"
      />
      <input
        aria-label="restore-action"
        disabled={!onRestore}
        onClick={() => onRestore?.(selectedIngredient)}
        type="checkbox"
      />
      <input
        aria-label="details-action"
        disabled={!onSeeDetails}
        onClick={() => onSeeDetails?.(selectedIngredient)}
        type="checkbox"
      />
      <input
        aria-label="publish-action"
        disabled={!onPublish}
        onClick={() => onPublish?.(selectedIngredient, 'auto')}
        type="checkbox"
      />
      <input
        aria-label="download-action"
        disabled={!onDownload}
        onClick={() => onDownload?.(selectedIngredient)}
        type="checkbox"
      />
      <input
        aria-label="share-action"
        disabled={!onShare}
        onClick={() => onShare?.(selectedIngredient)}
        type="checkbox"
      />
      <input
        aria-label="prompt-action"
        disabled={!onUsePrompt}
        onClick={() => onUsePrompt?.(selectedIngredient)}
        type="checkbox"
      />
    </div>
  ),
}));

const useIngredientGenerationCost = vi.fn();

vi.mock('./use-ingredient-generation-cost', () => ({
  useIngredientGenerationCost: (...args: unknown[]) =>
    useIngredientGenerationCost(...args),
}));

vi.mock('./IngredientTagsControl', () => ({
  default: ({ ingredient }: { ingredient: { id: string } }) => (
    <div data-testid="tags-control">{ingredient.id}</div>
  ),
}));

vi.mock('./IngredientUsedInPosts', () => ({
  default: () => null,
}));

vi.mock('./IngredientStackStrip', () => ({
  default: () => null,
}));

vi.mock('./IngredientVersionHistory', () => ({
  default: ({ ingredientId }: { ingredientId: string }) => (
    <div data-testid="version-history">{ingredientId}</div>
  ),
}));

vi.mock('./IngredientLineageStrip', () => ({
  default: ({
    direction,
    ingredientId,
  }: {
    direction: string;
    ingredientId: string;
  }) => <div data-testid={`lineage-${direction}`}>{ingredientId}</div>,
}));

vi.mock('@ui/display/model-viewer/ModelViewer', () => ({
  default: ({
    alt,
    errorLabel,
    src,
  }: {
    alt: string;
    errorLabel: string;
    src: string;
  }) => (
    <div
      aria-label={alt}
      data-error-label={errorLabel}
      data-src={src}
      role="group"
    />
  ),
}));

vi.mock('@/features/library/review/ingredient-review-panel', () => ({
  default: ({ ingredient }: { ingredient: Pick<IIngredient, 'id'> }) => (
    <section aria-label="Review" data-testid="review-panel">
      {ingredient.id}
    </section>
  ),
}));
vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@ui/tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});
vi.mock('next/image', () => ({
  default: ({
    alt,
    src,
    className,
  }: {
    alt: string;
    src: string;
    className: string;
  }) => <img alt={alt} src={src} className={className} />,
}));
const ingredient = {
  category: IngredientCategory.IMAGE,
  id: 'asset-1',
  ingredientUrl: 'https://cdn.genfeed.ai/apple.jpg',
  metadataLabel: 'Apple',
} as IIngredient;

vi.mock('@/components/shell/use-available-rail-apps', () => ({
  useHasAppsBeyondDashboard: () => true,
  useIsAppAvailable: () => true,
  useIsHrefAvailable: () => () => true,
}));

function InspectorPreview({ video }: { video: IIngredient }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <IngredientInspectorRail
        ingredient={video}
        onOpenPreview={() => setOpen(true)}
      />
      <LibraryMediaDialog
        items={[video]}
        startIndex={0}
        open={open}
        onClose={() => setOpen(false)}
      />
    </>
  );
}

describe('IngredientInspectorRail', () => {
  beforeEach(() => {
    useIngredientGenerationCost.mockReturnValue(null);
  });

  it('keeps one review section through inspector refreshes and asset changes', () => {
    const { rerender } = render(
      <IngredientInspectorRail
        ingredient={{ ...ingredient, promptText: 'A red mug on a table' }}
      />,
    );
    expect(screen.getAllByRole('region', { name: 'Review' })).toHaveLength(1);

    rerender(
      <IngredientInspectorRail
        ingredient={{
          ...ingredient,
          metadataLabel: 'Updated apple',
          promptText: 'A red mug on a table',
        }}
      />,
    );
    expect(screen.getAllByRole('region', { name: 'Review' })).toHaveLength(1);

    rerender(
      <IngredientInspectorRail
        ingredient={{
          ...ingredient,
          id: 'asset-2',
          promptText: 'A blue bowl on a table',
        }}
      />,
    );
    expect(screen.getAllByRole('region', { name: 'Review' })).toHaveLength(1);
    expect(screen.getByRole('region', { name: 'Review' })).toHaveTextContent(
      'asset-2',
    );
    expect(screen.getByRole('region', { name: 'Prompt' })).toHaveTextContent(
      'A blue bowl on a table',
    );
  });

  it('uses the refreshed authorized preview and keeps pending originals hidden', () => {
    const { rerender } = render(
      <IngredientInspectorRail
        ingredient={{
          ...ingredient,
          mediaDelivery: {
            id: 'asset-1',
            state: 'READY',
            purpose: 'preview',
            url: 'https://media.test/protected-fresh',
            expiresAt: '2026-10-03T01:00:00Z',
          },
        }}
      />,
    );
    expect(screen.getByRole('img').getAttribute('src')).toBe(
      'https://media.test/protected-fresh',
    );
    rerender(
      <IngredientInspectorRail
        ingredient={{
          ...ingredient,
          mediaDelivery: {
            id: 'asset-1',
            state: 'PENDING',
            purpose: 'preview',
            url: null,
            expiresAt: null,
          },
        }}
      />,
    );
    expect(screen.queryByRole('img')).not.toBeInTheDocument();
  });
  it('shows the prompt right after the asset details, before tags', () => {
    render(
      <IngredientInspectorRail
        ingredient={{ ...ingredient, promptText: 'A red mug on a table' }}
      />,
    );

    const prompt = screen.getByRole('region', { name: 'Prompt' });
    expect(prompt).toHaveTextContent('A red mug on a table');
    expect(
      prompt.compareDocumentPosition(screen.getByTestId('tags-control')) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it('contains the whole image in a bounded preview', () => {
    render(<IngredientInspectorRail ingredient={ingredient} />);
    expect(screen.getByRole('img', { name: 'Apple' })).toHaveClass(
      'object-contain',
    );
    expect(
      screen.getByRole('img', { name: 'Apple' }).parentElement,
    ).toHaveClass('h-[clamp(12rem,35dvh,24rem)]');
  });
  it('plays the selected video instead of rendering its URL as an image', () => {
    render(
      <IngredientInspectorRail
        ingredient={{
          ...ingredient,
          category: IngredientCategory.VIDEO,
          ingredientUrl: 'https://cdn.genfeed.ai/apple.mp4',
        }}
      />,
    );
    const player = screen.getByLabelText('Video player');
    expect(player).toHaveAttribute(
      'src',
      'https://cdn.genfeed.ai/apple.mp4#t=0.001',
    );
    expect(
      screen.getByRole('slider', { name: 'Seek video' }),
    ).toBeInTheDocument();
    const play = vi
      .spyOn(HTMLMediaElement.prototype, 'play')
      .mockResolvedValue();
    fireEvent.click(screen.getByRole('button', { name: 'Play video' }));
    expect(play).toHaveBeenCalledOnce();
    play.mockRestore();
    expect(player).not.toHaveAttribute('autoplay');
  });
  it('shows the video itself, not the generic placeholder poster, once its metadata loads', () => {
    render(
      <IngredientInspectorRail
        ingredient={{
          ...ingredient,
          category: IngredientCategory.VIDEO,
          ingredientUrl: 'https://cdn.genfeed.ai/apple.mp4',
          thumbnailUrl: `${EnvironmentService.assetsEndpoint}/placeholders/portrait.jpg`,
        }}
      />,
    );
    const player = screen.getByLabelText('Video player');
    fireEvent.loadedMetadata(player);
    expect(screen.queryByAltText('Video thumbnail')).not.toBeInTheDocument();
    expect(player).toHaveClass('opacity-100');
  });
  it("covers a video with its grant's signed poster until it loads", () => {
    render(
      <IngredientInspectorRail
        ingredient={{
          ...ingredient,
          category: IngredientCategory.VIDEO,
          ingredientUrl: 'https://cdn.genfeed.ai/apple.mp4',
          mediaDelivery: {
            id: 'asset-1',
            state: 'READY',
            purpose: 'preview',
            expiresAt: '2999-01-01T00:00:00.000Z',
            thumbnailUrl: 'https://cdn.genfeed.ai/signed/poster.jpg?sig=1',
            url: 'https://cdn.genfeed.ai/signed/apple?sig=1',
          },
          thumbnailUrl: `${EnvironmentService.assetsEndpoint}/placeholders/portrait.jpg`,
        }}
      />,
    );
    expect(screen.getByAltText('Video thumbnail')).toHaveAttribute(
      'src',
      'https://cdn.genfeed.ai/signed/poster.jpg?sig=1',
    );
  });
  it('previews a 3D model in the viewer through its authorized grant, without a full-size button', () => {
    render(
      <IngredientInspectorRail
        ingredient={{
          ...ingredient,
          category: IngredientCategory.MODEL_3D,
          ingredientUrl: 'https://cdn.genfeed.ai/chair.glb',
          mediaDelivery: {
            id: 'asset-1',
            state: 'READY',
            purpose: 'preview',
            url: 'https://media.test/chair-signed.glb',
            expiresAt: '2026-10-03T01:00:00Z',
          },
          metadataLabel: 'Chair',
        }}
        onOpenPreview={vi.fn()}
      />,
    );

    const viewer = screen.getByRole('group', { name: 'Chair' });
    expect(viewer).toHaveAttribute(
      'data-src',
      'https://media.test/chair-signed.glb',
    );
    expect(viewer).toHaveAttribute(
      'data-error-label',
      'This 3D model could not be loaded.',
    );
    expect(screen.queryByRole('img')).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Open full-size preview' }),
    ).not.toBeInTheDocument();
  });

  it('hands the rendered inspector video position to the dialog and restores it paused on close', async () => {
    const user = userEvent.setup();
    const pause = vi
      .spyOn(HTMLMediaElement.prototype, 'pause')
      .mockImplementation(() => {});
    const video = {
      ...ingredient,
      id: 'playback-video',
      metadataLabel: 'Playback campaign',
      category: IngredientCategory.VIDEO,
      status: IngredientStatus.GENERATED,
      ingredientUrl: 'https://cdn.example/clip.mp4',
    };
    const { unmount } = render(<InspectorPreview video={video} />);
    const inspectorVideo = screen.getByLabelText(
      'Video player',
    ) as HTMLVideoElement;
    expect(inspectorVideo.tagName).toBe('VIDEO');
    inspectorVideo.currentTime = 11;
    await user.click(
      screen.getByRole('button', { name: 'Open full-size preview' }),
    );
    const preview = within(
      screen.getByRole('dialog', { name: 'Playback campaign' }),
    ).getByLabelText('Playback campaign') as HTMLVideoElement;
    fireEvent.loadedMetadata(preview);
    expect(preview.currentTime).toBe(11);
    preview.currentTime = 14;
    fireEvent.timeUpdate(preview);
    await user.keyboard('{Escape}');
    await waitFor(() =>
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument(),
    );
    expect(screen.getByLabelText('Video player')).toBe(inspectorVideo);
    expect(inspectorVideo.currentTime).toBe(14);
    expect(inspectorVideo.paused).toBe(true);
    unmount();
    pause.mockRestore();
  });

  it('opens the lightbox from the preview only when a handler is given', () => {
    const onOpenPreview = vi.fn();
    const { rerender } = render(
      <IngredientInspectorRail ingredient={ingredient} />,
    );
    expect(
      screen.queryByRole('button', { name: 'Open full-size preview' }),
    ).not.toBeInTheDocument();

    rerender(
      <IngredientInspectorRail
        ingredient={ingredient}
        onOpenPreview={onOpenPreview}
      />,
    );
    const preview = screen.getByRole('button', {
      name: 'Open full-size preview',
    });
    const publish = screen.getByRole('checkbox', { name: 'publish-action' });
    expect(
      preview.compareDocumentPosition(publish) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    fireEvent.click(preview);
    expect(onOpenPreview).toHaveBeenCalledOnce();
  });

  it.each([
    IngredientCategory.MUSIC,
    IngredientCategory.VOICE,
    IngredientCategory.AUDIO,
  ])(
    'offers playable audio controls instead of an unsupported full-size action for %s',
    (category) => {
      render(
        <IngredientInspectorRail
          ingredient={{
            ...ingredient,
            category,
            ingredientUrl: 'https://cdn.genfeed.ai/test.mp3',
          }}
          onOpenPreview={vi.fn()}
        />,
      );
      expect(
        screen.getByRole('button', { name: 'Play preview for Apple' }),
      ).toBeEnabled();
      expect(
        screen.getByRole('slider', { name: 'Seek Apple' }),
      ).toBeInTheDocument();
      expect(
        screen.queryByRole('button', { name: 'Open full-size preview' }),
      ).not.toBeInTheDocument();
    },
  );

  it('does not expose an audio original while its authorized preview is pending', () => {
    render(
      <IngredientInspectorRail
        ingredient={{
          ...ingredient,
          category: IngredientCategory.MUSIC,
          ingredientUrl: 'https://cdn.genfeed.ai/private-original.mp3',
          mediaDelivery: {
            id: 'asset-1',
            state: 'PENDING',
            purpose: 'preview',
            url: null,
            expiresAt: null,
          },
        }}
      />,
    );
    expect(
      screen.getByRole('button', { name: 'Play preview for Apple' }),
    ).toBeDisabled();
  });

  it.each([
    [IngredientCategory.IMAGE, 'Image', 'image'],
    [IngredientCategory.IMAGE_EDIT, 'Image', 'image'],
    [IngredientCategory.VIDEO, 'Video', 'video'],
  ] as const)(
    'shows a plain type value and matching icon for %s',
    (category, label, icon) => {
      render(
        <IngredientInspectorRail ingredient={{ ...ingredient, category }} />,
      );
      const value = screen.getByText('Type').nextElementSibling;
      expect(value).toHaveTextContent(label);
      expect(value?.querySelector('svg')).toHaveClass(`lucide-${icon}`);
      expect(value?.querySelector('svg')).toHaveAttribute(
        'aria-hidden',
        'true',
      );
    },
  );

  it('puts the tag control for this asset in the detail panel', () => {
    render(<IngredientInspectorRail ingredient={ingredient} />);

    expect(screen.getByTestId('tags-control')).toHaveTextContent('asset-1');
  });

  it('shows the versions of this asset', () => {
    render(<IngredientInspectorRail ingredient={ingredient} />);

    expect(screen.getByTestId('version-history')).toHaveTextContent('asset-1');
  });

  it('shows the references it was made from and where it was used', () => {
    render(<IngredientInspectorRail ingredient={ingredient} />);

    expect(screen.getByTestId('lineage-made-from')).toHaveTextContent(
      'asset-1',
    );
    expect(screen.getByTestId('lineage-used-in')).toHaveTextContent('asset-1');
  });

  it.each([
    [IngredientOrigin.UPLOADED, 'Uploaded'],
    [IngredientOrigin.IMPORTED, 'Imported'],
  ])('labels a %s asset in the detail panel', (origin, label) => {
    render(<IngredientInspectorRail ingredient={{ ...ingredient, origin }} />);

    // The header shelf badge also reads "Imported" for a reference asset, so
    // read the label from the Origin row itself.
    expect(
      screen.getByText('Origin').closest('div')?.querySelector('dd'),
    ).toHaveTextContent(label);
  });

  it('has no Origin row for a generated asset', () => {
    render(
      <IngredientInspectorRail
        ingredient={{ ...ingredient, origin: IngredientOrigin.GENERATED }}
      />,
    );

    expect(screen.queryByText('Origin')).not.toBeInTheDocument();
    expect(screen.queryByText('Generated')).not.toBeInTheDocument();
  });

  it('shows what produced a generated asset and its file details', () => {
    render(
      <IngredientInspectorRail
        ingredient={{
          ...ingredient,
          fileSize: 2_400_000,
          generationPrompt: 'A red mug on a desk',
          metadata: {
            createdAt: '2026-10-04T00:00:00.000Z',
            extension: 'png',
            height: 768,
            id: 'metadata-1',
            isDeleted: false,
            label: 'Apple',
            updatedAt: '2026-10-04T00:00:00.000Z',
            width: 1024,
          },
          modelUsed: 'black-forest-labs/flux-schnell',
          provider: 'replicate',
          style: 'cinematic',
        }}
      />,
    );

    const row = (label: string) =>
      screen.getByText(label).closest('div')?.querySelector('dd');

    expect(row('Model')).toHaveTextContent('black-forest-labs/flux-schnell');
    expect(row('Provider')).toHaveTextContent('replicate');
    expect(row('Style')).toHaveTextContent('cinematic');
    expect(row('Dimensions')).toHaveTextContent('1024 × 768');
    expect(row('Format')).toHaveTextContent('PNG');
    expect(row('File size')).toHaveTextContent('2.3 MB');
    expect(screen.getByText('Prompt')).toBeInTheDocument();
    expect(screen.getByText('A red mug on a desk')).toBeInTheDocument();
    expect(screen.queryByText('Duration')).not.toBeInTheDocument();
  });

  it('explains why a failed generation failed', () => {
    render(
      <IngredientInspectorRail
        ingredient={{
          ...ingredient,
          generationError: 'Provider rejected the prompt',
          status: IngredientStatus.FAILED,
        }}
      />,
    );

    expect(screen.getByText('Why it failed')).toBeInTheDocument();
    expect(screen.getByText('Provider rejected the prompt')).toHaveClass(
      'text-destructive',
    );
  });

  it('publishes and downloads the inspected asset from its quick actions', () => {
    render(<IngredientInspectorRail ingredient={ingredient} />);

    const publish = screen.getByRole('checkbox', { name: 'publish-action' });
    const download = screen.getByRole('checkbox', { name: 'download-action' });
    expect(publish).toBeEnabled();
    expect(download).toBeEnabled();

    fireEvent.click(publish);
    expect(openPostBatchModal).toHaveBeenCalledWith(ingredient);

    fireEvent.click(download);
    expect(handleDownload).toHaveBeenCalledWith(ingredient);
  });

  it('trashes the inspected asset, then refreshes the Library and closes', () => {
    const onDeleted = vi.fn();
    const refreshed = vi.fn();
    window.addEventListener(LIBRARY_ASSETS_REFRESH_EVENT, refreshed);
    render(
      <IngredientInspectorRail ingredient={ingredient} onDeleted={onDeleted} />,
    );

    const remove = screen.getByRole('checkbox', { name: 'delete-action' });
    expect(remove).toBeEnabled();
    fireEvent.click(remove);
    expect(handleDelete).toHaveBeenCalledWith(ingredient);
    expect(onDeleted).not.toHaveBeenCalled();

    // The shared delete handler names the asset once it is trashed.
    finishDelete?.(ingredient);
    expect(refreshed).toHaveBeenCalledTimes(1);
    expect(onDeleted).toHaveBeenCalledWith(ingredient);
    window.removeEventListener(LIBRARY_ASSETS_REFRESH_EVENT, refreshed);
  });

  it('restores a trashed asset, then refreshes the Library and closes', () => {
    const trashed = { ...ingredient, isDeleted: true } as IIngredient;
    const onDeleted = vi.fn();
    const refreshed = vi.fn();
    window.addEventListener(LIBRARY_ASSETS_REFRESH_EVENT, refreshed);
    render(
      <IngredientInspectorRail ingredient={trashed} onDeleted={onDeleted} />,
    );

    fireEvent.click(screen.getByRole('checkbox', { name: 'restore-action' }));
    expect(handleRestore).toHaveBeenCalledWith(trashed);

    finishRestore?.(trashed);
    expect(refreshed).toHaveBeenCalledTimes(1);
    expect(onDeleted).toHaveBeenCalledWith(trashed);
    window.removeEventListener(LIBRARY_ASSETS_REFRESH_EVENT, refreshed);
  });

  it('links See details to the asset page only when it has one', () => {
    const { rerender } = render(
      <IngredientInspectorRail ingredient={ingredient} />,
    );
    expect(
      screen.getByRole('checkbox', { name: 'details-action' }),
    ).toBeDisabled();

    rerender(
      <IngredientInspectorRail
        detailHref="/admin/content/ingredients/asset-1?type=image"
        ingredient={ingredient}
      />,
    );
    const details = screen.getByRole('checkbox', { name: 'details-action' });
    expect(details).toBeEnabled();
    fireEvent.click(details);
    expect(push).toHaveBeenCalledWith(
      '/admin/content/ingredients/asset-1?type=image',
    );
  });

  it('shares the asset and reuses its prompt in a new Agent thread', () => {
    push.mockClear();
    const { rerender } = render(
      <IngredientInspectorRail ingredient={ingredient} />,
    );
    fireEvent.click(screen.getByRole('checkbox', { name: 'share-action' }));
    expect(handleShare).toHaveBeenCalledWith(ingredient);
    expect(
      screen.getByRole('checkbox', { name: 'prompt-action' }),
    ).toBeDisabled();

    rerender(
      <IngredientInspectorRail
        ingredient={{ ...ingredient, promptText: 'A red mug' }}
      />,
    );
    fireEvent.click(screen.getByRole('checkbox', { name: 'prompt-action' }));
    expect(push).toHaveBeenCalledTimes(1);
    expect(push.mock.calls[0]?.[0]).toContain('A+red+mug');
  });

  it('omits the origin row when the asset carries none', () => {
    render(<IngredientInspectorRail ingredient={ingredient} />);

    expect(screen.queryByText('Origin')).not.toBeInTheDocument();
  });

  describe('credits', () => {
    const generated = {
      ...ingredient,
      origin: IngredientOrigin.GENERATED,
    } as IIngredient;

    it('shows what a settled generation cost', () => {
      useIngredientGenerationCost.mockReturnValue({
        credits: 1234.5,
        status: 'settled',
      });
      render(<IngredientInspectorRail ingredient={generated} />);

      expect(
        screen.getByText('Credits').closest('div')?.querySelector('dd'),
      ).toHaveTextContent('1,234.5');
      expect(useIngredientGenerationCost).toHaveBeenCalledWith('asset-1', true);
    });

    it('marks the figure while the generation is still running', () => {
      useIngredientGenerationCost.mockReturnValue({
        credits: 60,
        status: 'reserved',
      });
      render(<IngredientInspectorRail ingredient={generated} />);

      expect(
        screen.getByText('Credits').closest('div')?.querySelector('dd'),
      ).toHaveTextContent('60 (running)');
    });

    it('omits the row when nothing was charged', () => {
      useIngredientGenerationCost.mockReturnValue({
        credits: null,
        status: null,
      });
      render(<IngredientInspectorRail ingredient={generated} />);

      expect(screen.queryByText('Credits')).not.toBeInTheDocument();
    });

    it('does not ask for a cost on an asset that was not generated', () => {
      render(
        <IngredientInspectorRail
          ingredient={{ ...ingredient, origin: IngredientOrigin.UPLOADED }}
        />,
      );

      expect(useIngredientGenerationCost).toHaveBeenCalledWith(
        'asset-1',
        false,
      );
      expect(screen.queryByText('Credits')).not.toBeInTheDocument();
    });
  });
});
