import type { SaveAsCharacterProps } from '@genfeedai/props/characters/save-as-character.props';
import '@testing-library/jest-dom/vitest';
import { IngredientCategory, IngredientStatus } from '@genfeedai/contracts';
import type { IIngredient } from '@genfeedai/contracts/interfaces';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import IngredientQuickActions from '@ui/quick-actions/actions/IngredientQuickActions';
import { describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  canManage: true,
  push: vi.fn(),
  useQuickActions: vi.fn(),
}));

const { downloadWatermarked, notifyError } = vi.hoisted(() => ({
  downloadWatermarked: vi.fn(),
  notifyError: vi.fn(),
}));
vi.mock('@genfeedai/hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: () => async () => ({ downloadWatermarked }),
}));
vi.mock('@genfeedai/services/core/notifications.service', () => ({
  NotificationsService: { getInstance: () => ({ error: notifyError }) },
}));

vi.mock('@hooks/ui/use-storyboard-entry/use-storyboard-entry', () => ({
  useStoryboardEntry: () => ({
    canCreateFromAsset: () => false,
    createFromAsset: vi.fn(),
    isCreating: false,
  }),
}));

vi.mock(
  '@genfeedai/hooks/ui/ingredient/use-can-manage-asset/use-can-manage-asset',
  () => ({ useCanManageAsset: () => mocks.canManage }),
);
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: mocks.push }) }));
vi.mock('@genfeedai/hooks/navigation/use-org-url', () => ({
  useOrgUrl: () => ({ href: (path: string) => `/org/brand${path}` }),
}));

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@ui/tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});

vi.mock('@ui/quick-actions/hooks/use-quick-actions/use-quick-actions', () => ({
  useQuickActions: vi.fn(
    (params: {
      handlers: {
        onDownload?: unknown;
        onUsePrompt?: (ingredient: IIngredient) => void;
      };
      hasPromptControl?: boolean;
      hasScopeControl?: boolean;
      hasStatusControl?: boolean;
      isVideo?: boolean;
      loadingStates?: Record<string, boolean>;
    }) => {
      const override = mocks.useQuickActions(params);
      if (override) {
        return override;
      }
      const primaryAction = {
        id: 'see-details',
        label: 'Open',
        onClick: vi.fn(),
        variant: 'primary' as const,
      };

      const contextActions = [];
      if (params.hasPromptControl) {
        contextActions.push({ id: 'prompt' });
      }
      if (params.hasStatusControl) {
        contextActions.push({ id: 'status' });
      }
      if (params.hasScopeControl) {
        contextActions.push({ id: 'scope' });
      }

      return {
        actions: params.handlers.onDownload
          ? [
              primaryAction,
              { id: 'download', label: 'Download', onClick: vi.fn() },
            ]
          : [primaryAction],
        contextActions,
        menuActions: [],
        primaryActions: [primaryAction],
      };
    },
  ),
}));

vi.mock('@ui/dropdowns/prompt/DropdownPrompt', () => ({
  default: () => <div data-testid="dropdown-prompt" />,
}));

vi.mock('@ui/dropdowns/status/DropdownStatus', () => ({
  default: () => <div data-testid="dropdown-status" />,
}));

vi.mock('@ui/dropdowns/scope/DropdownScope', () => ({
  default: () => <div data-testid="dropdown-scope" />,
}));

vi.mock('@ui/characters/SaveAsCharacter', () => ({
  default: ({ children }: SaveAsCharacterProps) =>
    children?.(
      {
        id: 'save-as-character',
        label: 'Save as character',
        onClick: vi.fn(),
      },
      [],
    ),
}));

describe('IngredientQuickActions', () => {
  const ingredient = {
    category: IngredientCategory.IMAGE,
    id: 'ingredient-1',
    promptText: 'test prompt',
  } as IIngredient;

  it.each([
    IngredientCategory.IMAGE,
    IngredientCategory.IMAGE_EDIT,
    IngredientCategory.VIDEO,
    IngredientCategory.VIDEO_EDIT,
  ])(
    'places original and watermarked download in the overflow menu for %s',
    (category) => {
      render(
        <IngredientQuickActions
          selectedIngredient={{ ...ingredient, category }}
          onDownload={vi.fn()}
        />,
      );
      expect(
        screen.queryByRole('button', { name: /download/i }),
      ).not.toBeInTheDocument();
      fireEvent.pointerDown(screen.getByRole('button', { name: 'More' }), {
        button: 0,
        ctrlKey: false,
      });
      expect(
        screen.getByRole('menuitem', { name: 'Download original' }),
      ).toBeInTheDocument();
      expect(
        screen.getByRole('menuitem', { name: 'Download with watermark' }),
      ).toBeInTheDocument();
    },
  );

  function openDownloads() {
    const original = vi.fn();
    render(
      <IngredientQuickActions
        selectedIngredient={ingredient}
        onDownload={original}
      />,
    );
    fireEvent.pointerDown(screen.getByRole('button', { name: 'More' }), {
      button: 0,
    });
    return original;
  }

  it('downloads the selected original from More', () => {
    const original = openDownloads();
    fireEvent.click(
      screen.getByRole('menuitem', { name: 'Download original' }),
    );
    expect(original).toHaveBeenCalledWith(ingredient);
  });

  it('requests the watermarked asset without downloading the original', async () => {
    const original = openDownloads();
    fireEvent.click(
      screen.getByRole('menuitem', { name: 'Download with watermark' }),
    );
    await waitFor(() =>
      expect(downloadWatermarked).toHaveBeenCalledWith(ingredient.id),
    );
    expect(original).not.toHaveBeenCalled();
  });

  it('reports a refused watermark export without falling back to the original', async () => {
    const refused = new Error('Configure a watermark in brand settings first');
    refused.name = 'WatermarkExportError';
    downloadWatermarked.mockRejectedValueOnce(refused);
    const original = openDownloads();
    fireEvent.click(
      screen.getByRole('menuitem', { name: 'Download with watermark' }),
    );
    await waitFor(() =>
      expect(notifyError).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({ description: refused.message }),
      ),
    );
    expect(original).not.toHaveBeenCalled();
  });

  it('renders the primary action group', () => {
    render(<IngredientQuickActions selectedIngredient={ingredient} />);

    expect(screen.getByTestId('primary-actions-group')).toBeInTheDocument();
  });

  it('renders the quieter context group on non-masonry surfaces', () => {
    render(
      <IngredientQuickActions
        selectedIngredient={ingredient}
        onCopy={vi.fn()}
        onRefresh={vi.fn()}
        onScopeChange={vi.fn()}
      />,
    );

    expect(screen.getByTestId('context-actions-group')).toBeInTheDocument();
    expect(screen.getByTestId('dropdown-prompt')).toBeInTheDocument();
    expect(screen.getByTestId('dropdown-status')).toBeInTheDocument();
    expect(screen.getByTestId('dropdown-scope')).toBeInTheDocument();
  });

  it('keeps quick-action shells on the shared radius', () => {
    render(
      <IngredientQuickActions
        selectedIngredient={ingredient}
        onCopy={vi.fn()}
        onRefresh={vi.fn()}
        onScopeChange={vi.fn()}
      />,
    );

    for (const testId of ['primary-actions-group', 'context-actions-group']) {
      const shell = screen.getByTestId(testId);
      expect(shell).toHaveClass('rounded-lg');
      expect(shell.className).not.toContain('rounded-full');
    }
  });

  it('flattens into a sidebar header without the floating shell', () => {
    render(
      <IngredientQuickActions
        selectedIngredient={ingredient}
        isHeaderEmbedded
        onDownload={vi.fn()}
        onCopy={vi.fn()}
        onRefresh={vi.fn()}
        onScopeChange={vi.fn()}
      />,
    );

    const group = screen.getByTestId('header-embedded-actions');
    expect(group.className).not.toContain('rounded-lg');
    expect(
      screen.queryByRole('button', { name: /download/i }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByTestId('primary-actions-group'),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByTestId('context-actions-group'),
    ).not.toBeInTheDocument();
  });

  it('collapses a masonry tile to the overflow menu alone', () => {
    render(
      <IngredientQuickActions
        selectedIngredient={ingredient}
        isMasonryCompact
        onCopy={vi.fn()}
        onRefresh={vi.fn()}
        onScopeChange={vi.fn()}
      />,
    );

    expect(
      screen.queryByTestId('context-actions-group'),
    ).not.toBeInTheDocument();
    expect(screen.queryByTestId('dropdown-prompt')).not.toBeInTheDocument();
    expect(screen.queryByTestId('dropdown-status')).not.toBeInTheDocument();
    expect(screen.queryByTestId('dropdown-scope')).not.toBeInTheDocument();
    expect(
      screen.queryByTestId('primary-actions-group'),
    ).not.toBeInTheDocument();
    expect(screen.getByTestId('masonry-compact-actions')).toHaveClass(
      'bg-black',
    );
    const more = screen.getByRole('button', { name: 'More' });
    expect(more).toHaveClass('size-7');
    expect(more.className).not.toContain('ring-ring');
    expect(more.className.split(/\s+/)).not.toContain('h-8');
  });

  it('uses reprompt as the compact masonry use-prompt action', () => {
    const onReprompt = vi.fn();
    mocks.useQuickActions.mockClear();

    render(
      <IngredientQuickActions
        selectedIngredient={ingredient}
        isMasonryCompact
        onReprompt={onReprompt}
      />,
    );

    const params = mocks.useQuickActions.mock.calls.at(-1)?.[0] as {
      handlers: {
        onUsePrompt?: (ingredient: IIngredient) => void;
      };
    };
    expect(params.handlers.onUsePrompt).toBe(onReprompt);
  });

  it('passes on the way to add captions, with its name', () => {
    const onAddCaptions = vi.fn();
    mocks.useQuickActions.mockClear();

    render(
      <IngredientQuickActions
        selectedIngredient={{
          ...ingredient,
          category: IngredientCategory.VIDEO,
        }}
        onAddCaptions={onAddCaptions}
      />,
    );

    const params = mocks.useQuickActions.mock.calls.at(-1)?.[0] as {
      copy: { addCaptions?: { label: string } };
      handlers: { onAddCaptions?: (ingredient: IIngredient) => void };
    };
    expect(params.handlers.onAddCaptions).toBe(onAddCaptions);
    expect(params.copy.addCaptions?.label).toBe('ui.quickActions.addCaptions');
  });

  it('forwards isReversing loading state and treats VIDEO_EDIT as video', () => {
    mocks.useQuickActions.mockClear();

    render(
      <IngredientQuickActions
        selectedIngredient={{
          ...ingredient,
          category: IngredientCategory.VIDEO_EDIT,
        }}
        isReversing
      />,
    );

    const params = mocks.useQuickActions.mock.calls.at(-1)?.[0] as {
      isVideo: boolean;
      loadingStates: { isReversing: boolean };
    };
    expect(params.isVideo).toBe(true);
    expect(params.loadingStates.isReversing).toBe(true);
  });

  it('opens an image editing draft from a ready Library image', () => {
    render(
      <IngredientQuickActions
        selectedIngredient={{
          ...ingredient,
          ingredientUrl: 'https://example.com/source.png',
          status: IngredientStatus.GENERATED,
        }}
        isMasonryCompact
      />,
    );
    fireEvent.pointerDown(screen.getByRole('button', { name: 'More' }), {
      button: 0,
      ctrlKey: false,
    });
    fireEvent.click(screen.getByRole('menuitem', { name: 'Edit image' }));
    expect(mocks.push).toHaveBeenCalledWith(
      '/org/brand/playground?editImage=ingredient-1',
    );
  });

  it('makes an element from a validated image and says why another cannot be one', () => {
    mocks.push.mockClear();
    const chooseCreateElement = (status: IngredientStatus) => {
      const { unmount } = render(
        <IngredientQuickActions
          selectedIngredient={{ ...ingredient, status }}
          isMasonryCompact
        />,
      );
      fireEvent.pointerDown(screen.getByRole('button', { name: 'More' }), {
        button: 0,
        ctrlKey: false,
      });
      fireEvent.click(screen.getByRole('menuitem', { name: 'Create element' }));
      unmount();
    };

    chooseCreateElement(IngredientStatus.GENERATED);
    expect(mocks.push).not.toHaveBeenCalled();
    expect(notifyError).toHaveBeenCalledWith(
      'Validate this image first. Only validated images can become an element.',
    );

    chooseCreateElement(IngredientStatus.VALIDATED);
    expect(mocks.push).toHaveBeenCalledWith(
      '/org/brand/library/references?elementSource=ingredient-1',
    );
  });

  it('offers Save as character in the image overflow menu', () => {
    render(
      <IngredientQuickActions
        selectedIngredient={{
          ...ingredient,
          ingredientUrl: 'https://example.com/image.png',
          status: IngredientStatus.GENERATED,
        }}
        isMasonryCompact
      />,
    );
    fireEvent.pointerDown(screen.getByRole('button', { name: 'More' }), {
      button: 0,
      ctrlKey: false,
    });
    expect(
      screen.getByRole('menuitem', { name: 'Save as character' }),
    ).toBeInTheDocument();
  });

  it('shows a direct full-size preview button on compact masonry tiles when wired', () => {
    const onOpenFullSize = vi.fn();

    render(
      <IngredientQuickActions
        selectedIngredient={ingredient}
        isMasonryCompact
        onOpenFullSize={onOpenFullSize}
      />,
    );

    const openButton = screen.getByRole('button', {
      name: 'Open full-size preview',
    });
    expect(openButton).toHaveClass('size-7');
    fireEvent.click(openButton);
    expect(onOpenFullSize).toHaveBeenCalledWith(ingredient);
  });

  it.each([
    { canManage: true, offered: ['delete', 'restore'] },
    { canManage: false, offered: [] },
  ])(
    'offers Delete and Restore only to who may manage the asset: $canManage',
    ({ canManage, offered }) => {
      mocks.canManage = canManage;
      let handlers: Record<string, unknown> = {};
      mocks.useQuickActions.mockImplementationOnce((params) => {
        handlers = params.handlers;
        return undefined;
      });
      render(
        <IngredientQuickActions
          selectedIngredient={ingredient}
          onDelete={vi.fn()}
          onDownload={vi.fn()}
          onRestore={vi.fn()}
        />,
      );
      mocks.canManage = true;

      expect([
        ...(handlers.onDelete ? ['delete'] : []),
        ...(handlers.onRestore ? ['restore'] : []),
      ]).toEqual(offered);
      expect(handlers.onDownload).toBeDefined();
    },
  );

  it('places Publish at the trailing edge of header-embedded actions, after secondary controls', () => {
    mocks.useQuickActions.mockReturnValueOnce({
      actions: [
        { id: 'publish', label: 'Publish', onClick: vi.fn() },
        { id: 'share', label: 'Share', onClick: vi.fn() },
        { id: 'delete', label: 'Delete', onClick: vi.fn() },
      ],
      contextActions: [],
      menuActions: [{ id: 'delete', label: 'Delete', onClick: vi.fn() }],
      primaryActions: [
        { id: 'publish', label: 'Publish', onClick: vi.fn() },
        { id: 'share', label: 'Share', onClick: vi.fn() },
      ],
    });

    render(
      <IngredientQuickActions
        selectedIngredient={ingredient}
        isHeaderEmbedded
        onPublish={vi.fn()}
        onShare={vi.fn()}
        onDelete={vi.fn()}
      />,
    );

    const group = screen.getByTestId('header-embedded-actions');
    const buttons = Array.from(group.querySelectorAll('button')).map(
      (btn) => btn.getAttribute('aria-label') || btn.textContent?.trim(),
    );
    expect(buttons[buttons.length - 1]).toBe('Publish');
    expect(buttons.indexOf('Share')).toBeLessThan(buttons.indexOf('Publish'));
    expect(buttons.indexOf('More')).toBeLessThan(buttons.indexOf('Publish'));
  });
});
