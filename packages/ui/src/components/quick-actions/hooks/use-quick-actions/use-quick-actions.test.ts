import {
  IngredientCategory,
  IngredientFormat,
  IngredientStatus,
} from '@genfeedai/contracts';
import type { IIngredient } from '@genfeedai/contracts/interfaces';
import { renderHook } from '@testing-library/react';
import { useQuickActions } from '@ui/quick-actions/hooks/use-quick-actions/use-quick-actions';
import { describe, expect, it, vi } from 'vitest';

const mockHandlers = {
  onAddCaptions: vi.fn(),
  onAddTextOverlay: vi.fn(),
  onClone: vi.fn(),
  onConvertToGif: vi.fn(),
  onConvertToVideo: vi.fn(),
  onCopy: vi.fn(),
  onCreateVariation: vi.fn(),
  onDelete: vi.fn(),
  onDownload: vi.fn(),
  onGenerateCaptions: vi.fn(),
  onLandscape: vi.fn(),
  onMarkArchived: vi.fn(),
  onMarkRejected: vi.fn(),
  onMarkValidated: vi.fn(),
  onMirror: vi.fn(),
  onPortrait: vi.fn(),
  onPublish: vi.fn(),
  onRepostVariant: vi.fn(),
  onReverse: vi.fn(),
  onSeeDetails: vi.fn(),
  onSetAsBanner: vi.fn(),
  onSetAsLogo: vi.fn(),
  onShare: vi.fn(),
  onSquare: vi.fn(),
  onToggleFavorite: vi.fn(),
  onMultiply: vi.fn(),
  onTranslate: vi.fn(),
  onTrim: vi.fn(),
  onUpscale: vi.fn(),
  onUseAsVideoReference: vi.fn(),
  onUsePrompt: vi.fn(),
};

const mockLoadingStates = {
  isAddingTextOverlay: false,
  isCloning: false,
  isConverting: false,
  isConvertingToVideo: false,
  isDeleting: false,
  isDownloading: false,
  isGeneratingCaptions: false,
  isLandscaping: false,
  isMarkingArchived: false,
  isMarkingRejected: false,
  isMarkingValidated: false,
  isMirroring: false,
  isPortraiting: false,
  isPublishing: false,
  isReversing: false,
  isSettingAsBanner: false,
  isSettingAsLogo: false,
  isSquaring: false,
  isTogglingFavorite: false,
  isTrimming: false,
  isUpscaling: false,
  isUsingPrompt: false,
};

const quickActionCopy = {
  addCaptions: { label: 'Add captions', tooltip: 'Draw the words' },
  multiply: { label: 'Multiply', tooltip: 'Make versions' },
  openInEditor: { label: 'Open Editor', tooltip: 'Open in the editor' },
  rename: 'Rename',
  repostVariant: {
    label: 'Repost variant',
    tooltip: 'Make a new version to repost',
  },
  resize: {
    [IngredientFormat.LANDSCAPE]: 'Resize to Landscape',
    [IngredientFormat.PORTRAIT]: 'Resize to Portrait',
    [IngredientFormat.SQUARE]: 'Resize to Square',
  },
  translate: {
    label: 'Translate',
    tooltip: 'Dub into other languages',
  },
};

function createMockIngredient(
  overrides: Partial<IIngredient> = {},
): IIngredient {
  return {
    category: IngredientCategory.IMAGE,
    id: 'ingredient-1',
    ingredientFormat: IngredientFormat.PORTRAIT,
    promptText: 'test prompt',
    status: IngredientStatus.GENERATED,
    ...overrides,
  } as IIngredient;
}

describe('useQuickActions', () => {
  it('returns empty groups when no ingredient is selected', () => {
    const { result } = renderHook(() =>
      useQuickActions({
        handlers: mockHandlers,
        isVideo: false,
        loadingStates: mockLoadingStates,
        selectedIngredient: null,
      }),
    );

    expect(result.current.actions).toEqual([]);
    expect(result.current.contextActions).toEqual([]);
    expect(result.current.primaryActions).toEqual([]);
    expect(result.current.menuActions).toEqual([]);
  });

  it('chooses image-first primary actions when available', () => {
    const { result } = renderHook(() =>
      useQuickActions({
        handlers: mockHandlers,
        isVideo: false,
        loadingStates: mockLoadingStates,
        selectedIngredient: createMockIngredient(),
      }),
    );

    expect(result.current.primaryActions.map((action) => action.id)).toEqual([
      'see-details',
      'remix',
      'use-as-video-reference',
    ]);
  });

  it('offers a 3D model details, download and share, and never publish', () => {
    const { result } = renderHook(() =>
      useQuickActions({
        handlers: mockHandlers,
        isVideo: false,
        loadingStates: mockLoadingStates,
        selectedIngredient: createMockIngredient({
          category: IngredientCategory.MODEL_3D,
        }),
      }),
    );

    expect(result.current.primaryActions.map((action) => action.id)).toEqual([
      'see-details',
      'download',
      'share',
    ]);
    expect(result.current.actions.map((action) => action.id)).not.toContain(
      'publish',
    );
  });

  it('keeps convert-to-video as the image fallback when storyboard is unavailable', () => {
    const { onUseAsVideoReference: _unused, ...handlers } = mockHandlers;

    const { result } = renderHook(() =>
      useQuickActions({
        handlers,
        isVideo: false,
        loadingStates: mockLoadingStates,
        selectedIngredient: createMockIngredient(),
      }),
    );

    expect(result.current.primaryActions.map((action) => action.id)).toEqual([
      'see-details',
      'remix',
      'convert-to-video',
    ]);
  });

  it('chooses video-first primary actions when available', () => {
    const { result } = renderHook(() =>
      useQuickActions({
        handlers: mockHandlers,
        isVideo: true,
        loadingStates: mockLoadingStates,
        selectedIngredient: createMockIngredient({
          category: IngredientCategory.VIDEO,
        }),
      }),
    );

    expect(result.current.primaryActions.map((action) => action.id)).toEqual([
      'see-details',
      'trim',
      'captions',
    ]);
  });

  it('offers Open in Editor and resize to every other format on videos when opted in', () => {
    const { result } = renderHook(() =>
      useQuickActions({
        copy: quickActionCopy,
        handlers: {
          ...mockHandlers,
          onOpenInEditor: vi.fn(),
          onResize: vi.fn(),
        },
        isVideo: true,
        loadingStates: mockLoadingStates,
        selectedIngredient: createMockIngredient({
          category: IngredientCategory.VIDEO,
          ingredientFormat: IngredientFormat.PORTRAIT,
        }),
      }),
    );

    const ids = result.current.menuActions.map((action) => action.id);
    expect(ids).toContain('open-in-editor');
    expect(ids).toEqual(
      expect.arrayContaining(['resize-square', 'resize-landscape']),
    );
    expect(ids).not.toContain('resize-portrait');
  });

  it('leaves Open in Editor and resize off surfaces that do not opt in', () => {
    const { result } = renderHook(() =>
      useQuickActions({
        handlers: mockHandlers,
        isVideo: true,
        loadingStates: mockLoadingStates,
        selectedIngredient: createMockIngredient({
          category: IngredientCategory.VIDEO,
        }),
      }),
    );

    const ids = result.current.actions.map((action) => action.id);
    expect(ids).not.toContain('open-in-editor');
    expect(ids.some((id) => id.startsWith('resize-'))).toBe(false);
  });

  it('never offers video resize on images', () => {
    const { result } = renderHook(() =>
      useQuickActions({
        handlers: {
          ...mockHandlers,
          onOpenInEditor: vi.fn(),
          onResize: vi.fn(),
        },
        isVideo: false,
        loadingStates: mockLoadingStates,
        selectedIngredient: createMockIngredient(),
      }),
    );

    const ids = result.current.actions.map((action) => action.id);
    expect(ids).not.toContain('open-in-editor');
    expect(ids.some((id) => id.startsWith('resize-'))).toBe(false);
  });

  it('uses processing-safe primary actions with icons', () => {
    const { result } = renderHook(() =>
      useQuickActions({
        handlers: mockHandlers,
        isVideo: false,
        loadingStates: mockLoadingStates,
        selectedIngredient: createMockIngredient({
          status: IngredientStatus.PROCESSING,
        }),
      }),
    );

    expect(result.current.primaryActions.map((action) => action.id)).toEqual([
      'see-details',
      'download',
      'publish',
    ]);
    expect(result.current.primaryActions[1]?.isDisabled).toBe(true);
    expect(result.current.primaryActions[1]?.icon).toBeDefined();
    expect(result.current.primaryActions[2]?.isDisabled).toBe(true);
    expect(result.current.primaryActions[2]?.icon).toBeDefined();
  });

  it('does not duplicate primary actions inside the menu', () => {
    const { result } = renderHook(() =>
      useQuickActions({
        handlers: mockHandlers,
        isVideo: false,
        loadingStates: mockLoadingStates,
        selectedIngredient: createMockIngredient(),
      }),
    );

    const primaryIds = new Set(
      result.current.primaryActions.map((action) => action.id),
    );

    result.current.menuActions.forEach((action) => {
      expect(primaryIds.has(action.id)).toBe(false);
    });
  });

  it.each([
    ['an image', false, IngredientCategory.IMAGE],
    ['a video', true, IngredientCategory.VIDEO],
  ])('offers Rename in the menu of %s', (_kind, isVideo, category) => {
    const { result } = renderHook(() =>
      useQuickActions({
        copy: quickActionCopy,
        handlers: { ...mockHandlers, onRename: vi.fn() },
        isVideo,
        loadingStates: mockLoadingStates,
        selectedIngredient: createMockIngredient({ category }),
      }),
    );

    expect(
      result.current.menuActions.find((action) => action.id === 'rename')
        ?.label,
    ).toBe('Rename');
  });

  it('leaves Rename out where the surface cannot rename', () => {
    const { result } = renderHook(() =>
      useQuickActions({
        copy: quickActionCopy,
        handlers: mockHandlers,
        isVideo: false,
        loadingStates: mockLoadingStates,
        selectedIngredient: createMockIngredient(),
      }),
    );

    expect(result.current.actions.map((action) => action.id)).not.toContain(
      'rename',
    );
  });

  it('keeps displaced download and publish actions in the menu', () => {
    const { result } = renderHook(() =>
      useQuickActions({
        handlers: mockHandlers,
        isVideo: false,
        loadingStates: mockLoadingStates,
        selectedIngredient: createMockIngredient(),
      }),
    );

    expect(result.current.menuActions.map((action) => action.id)).toEqual(
      expect.arrayContaining(['download', 'publish']),
    );
  });

  it('keeps compact prompt and review actions in the shared menu', () => {
    const { result } = renderHook(() =>
      useQuickActions({
        handlers: mockHandlers,
        isVideo: false,
        loadingStates: mockLoadingStates,
        selectedIngredient: createMockIngredient(),
      }),
    );

    expect(result.current.menuActions.map((action) => action.id)).toEqual(
      expect.arrayContaining([
        'copy-prompt',
        'mark-validated',
        'mark-rejected',
        'mark-archived',
      ]),
    );
  });

  it('does not offer the video-only mirror action for images', () => {
    const image = renderHook(() =>
      useQuickActions({
        handlers: mockHandlers,
        isVideo: false,
        loadingStates: mockLoadingStates,
        selectedIngredient: createMockIngredient(),
      }),
    );
    const video = renderHook(() =>
      useQuickActions({
        handlers: mockHandlers,
        isVideo: true,
        loadingStates: mockLoadingStates,
        selectedIngredient: createMockIngredient({
          category: IngredientCategory.VIDEO,
        }),
      }),
    );

    expect(
      image.result.current.actions.some((action) => action.id === 'mirror'),
    ).toBe(false);
    expect(
      video.result.current.actions.some((action) => action.id === 'mirror'),
    ).toBe(true);
  });

  it.each(['repost-variant', 'translate', 'add-captions', 'multiply'])(
    'offers %s on videos only, inside the Transform menu',
    (id) => {
      const image = renderHook(() =>
        useQuickActions({
          copy: quickActionCopy,
          handlers: mockHandlers,
          isVideo: false,
          loadingStates: mockLoadingStates,
          selectedIngredient: createMockIngredient(),
        }),
      );
      const video = renderHook(() =>
        useQuickActions({
          copy: quickActionCopy,
          handlers: mockHandlers,
          isVideo: true,
          loadingStates: mockLoadingStates,
          selectedIngredient: createMockIngredient({
            category: IngredientCategory.VIDEO,
          }),
        }),
      );

      expect(
        image.result.current.actions.some((action) => action.id === id),
      ).toBe(false);
      expect(
        video.result.current.actions.find((action) => action.id === id),
      ).toMatchObject({ sectionLabel: 'Transform' });
    },
  );

  it('does not duplicate review actions beside the full status control', () => {
    const { result } = renderHook(() =>
      useQuickActions({
        handlers: mockHandlers,
        hasStatusControl: true,
        isVideo: false,
        loadingStates: mockLoadingStates,
        selectedIngredient: createMockIngredient(),
      }),
    );

    expect(
      result.current.menuActions.some((action) =>
        action.id.startsWith('mark-'),
      ),
    ).toBe(false);
  });

  it('groups menu actions into ordered sections', () => {
    const { result } = renderHook(() =>
      useQuickActions({
        handlers: mockHandlers,
        isVideo: false,
        loadingStates: mockLoadingStates,
        selectedIngredient: createMockIngredient(),
      }),
    );

    expect(result.current.menuActions[0]?.sectionLabel).toBe('Transform');
    expect(
      result.current.menuActions.some(
        (action) =>
          action.sectionLabel === 'Branding' && action.id === 'set-as-logo',
      ),
    ).toBe(true);
    expect(
      result.current.menuActions.some(
        (action) => action.sectionLabel === 'Library',
      ),
    ).toBe(true);
    expect(
      result.current.menuActions.some(
        (action) => action.sectionLabel === 'Danger' && action.id === 'delete',
      ),
    ).toBe(true);
  });

  it('exposes context controls separately from quick actions', () => {
    const { result } = renderHook(() =>
      useQuickActions({
        handlers: mockHandlers,
        hasPromptControl: true,
        hasScopeControl: true,
        hasStatusControl: true,
        isVideo: false,
        loadingStates: mockLoadingStates,
        selectedIngredient: createMockIngredient(),
      }),
    );

    expect(result.current.contextActions.map((action) => action.id)).toEqual([
      'prompt',
      'status',
      'scope',
    ]);
  });

  it('removes copy-prompt from the menu when the prompt context control is visible', () => {
    const { result } = renderHook(() =>
      useQuickActions({
        handlers: mockHandlers,
        hasPromptControl: true,
        isVideo: false,
        loadingStates: mockLoadingStates,
        selectedIngredient: createMockIngredient(),
      }),
    );

    expect(
      result.current.menuActions.some((action) => action.id === 'copy-prompt'),
    ).toBe(false);
  });

  it('keeps copy-prompt available in the menu when compact mode hides context controls', () => {
    const { result } = renderHook(() =>
      useQuickActions({
        handlers: mockHandlers,
        hasPromptControl: false,
        isVideo: false,
        loadingStates: mockLoadingStates,
        selectedIngredient: createMockIngredient(),
      }),
    );

    expect(
      result.current.menuActions.some((action) => action.id === 'copy-prompt'),
    ).toBe(true);
  });
});
