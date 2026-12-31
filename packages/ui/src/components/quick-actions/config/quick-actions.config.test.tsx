import {
  AssetScope,
  IngredientCategory,
  IngredientFormat,
  IngredientStatus,
} from '@genfeedai/contracts';
import type { IIngredient } from '@genfeedai/contracts/interfaces';
import { createIngredientFixture } from '@genfeedai/helpers/testing/entity-fixtures';
import { render } from '@testing-library/react';
import * as QuickActionsConfig from '@ui/quick-actions/config/quick-actions.config';
import { describe, expect, it, vi } from 'vitest';

describe('QuickActionsConfig', () => {
  it('offers keyboard-named video remix only for eligible user media and keeps Editor separate', async () => {
    const handler = vi.fn();
    const ingredient = {
      id: 'owned-video',
      scope: AssetScope.USER,
      category: IngredientCategory.VIDEO,
      status: IngredientStatus.UPLOADED,
    } as IIngredient;
    const copy = { label: 'Remix Video', tooltip: 'Remix Video' };
    const action = QuickActionsConfig.createRemixVideoAction(
      ingredient,
      handler,
      copy,
    );
    expect(action).toMatchObject({
      id: 'remix-video',
      label: 'Remix Video',
      tooltip: 'Remix Video',
    });
    await action?.onClick();
    expect(handler).toHaveBeenCalledWith(ingredient);
    expect(
      QuickActionsConfig.createOpenInEditorAction(ingredient, handler, {
        label: 'Open Editor',
        tooltip: 'Open Editor',
      })?.id,
    ).toBe('open-in-editor');
    for (const patch of [
      { scope: AssetScope.PUBLIC },
      { isDeleted: true },
      { status: IngredientStatus.PROCESSING },
    ]) {
      expect(
        QuickActionsConfig.createRemixVideoAction(
          { ...ingredient, ...patch },
          handler,
          copy,
        ),
      ).toBeNull();
    }
    expect(
      QuickActionsConfig.createRemixVideoAction(ingredient, handler, copy, true)
        ?.isLoading,
    ).toBe(true);
  });

  it('creates publish action with auto platform argument', () => {
    const mockIngredient = createIngredientFixture({ id: '1' });
    const mockHandler = vi.fn();
    const action = QuickActionsConfig.createPublishAction(
      mockIngredient,
      mockHandler,
    );
    expect(action).toMatchObject({ id: 'publish', variant: 'primary' });
    action?.onClick();
    expect(mockHandler).toHaveBeenCalledWith(mockIngredient, 'auto');
  });

  it('exposes image variation as a contextual Remix action', () => {
    const ingredient = { id: 'ingredient-1' } as IIngredient;
    const handler = vi.fn();

    const action = QuickActionsConfig.createVariationAction(
      ingredient,
      handler,
    );

    expect(action).toMatchObject({
      id: 'remix',
      label: 'Remix',
      tooltip: 'Remix this image',
    });
    action?.onClick();
    expect(handler).toHaveBeenCalledWith(ingredient);
  });

  it('exposes copy and review actions as menu actions', () => {
    const ingredient = {
      id: 'ingredient-1',
      promptText: 'A prompt',
    } as IIngredient;
    const handler = vi.fn();

    expect(
      QuickActionsConfig.createCopyPromptAction(ingredient, handler),
    ).toMatchObject({ id: 'copy-prompt', showInMenu: true });
    expect(
      QuickActionsConfig.createMarkValidatedAction(ingredient, handler),
    ).toMatchObject({ id: 'mark-validated', showInMenu: true });
    expect(
      QuickActionsConfig.createMarkRejectedAction(ingredient, handler),
    ).toMatchObject({ id: 'mark-rejected', showInMenu: true });
    expect(
      QuickActionsConfig.createMarkArchivedAction(ingredient, handler),
    ).toMatchObject({ id: 'mark-archived', showInMenu: true });
  });

  it('describes deletion as a recoverable Trash action and inherits icon color', () => {
    const action = QuickActionsConfig.createDeleteAction(
      { id: 'ingredient-1' } as IIngredient,
      vi.fn(),
    );
    expect(action).toMatchObject({
      tooltip: 'Move this ingredient to Trash',
      variant: 'error',
    });
    const { container } = render(<div>{action?.icon}</div>);
    expect(container.querySelector('svg')).not.toHaveClass('text-destructive');
  });

  it('gives disabled placeholder actions matching icons so icon-only rows stay aligned', () => {
    for (const [id, label] of [
      ['open', 'Open'],
      ['download', 'Download'],
      ['publish', 'Publish'],
    ] as const) {
      const placeholder = QuickActionsConfig.createDisabledPlaceholderAction(
        id,
        label,
        'Unavailable',
      );
      expect(placeholder.isDisabled).toBe(true);
      expect(placeholder.icon).toBeDefined();
    }
  });

  it('wires reverse loading to isReversing and keeps share independent of isDownloading', () => {
    const actions = QuickActionsConfig.buildGeneratedQuickActions({
      handlers: {
        onReverse: vi.fn(),
        onShare: vi.fn(),
      },
      ingredient: {
        category: IngredientCategory.VIDEO,
        id: 'video-1',
        status: IngredientStatus.GENERATED,
      } as IIngredient,
      isVideo: true,
      loadingStates: {
        isDownloading: true,
        isReversing: true,
      },
    });

    expect(actions.find((a) => a.id === 'reverse')?.isLoading).toBe(true);
    expect(actions.find((a) => a.id === 'share')?.isLoading).toBeUndefined();
  });

  it.each([
    [IngredientStatus.GENERATED, true],
    [IngredientStatus.VALIDATED, true],
    [IngredientStatus.UPLOADED, true],
    [IngredientStatus.PROCESSING, false],
    [IngredientStatus.FAILED, false],
  ])(
    'offers translation and versions of a %s video: %s',
    (status, isOffered) => {
      const actions = QuickActionsConfig.buildGeneratedQuickActions({
        copy: {
          openInEditor: { label: 'Open Editor', tooltip: 'Open in the editor' },
          rename: 'Rename',
          repostVariant: { label: 'Repost variant', tooltip: 'New version' },
          resize: {
            [IngredientFormat.LANDSCAPE]: 'Resize to Landscape',
            [IngredientFormat.PORTRAIT]: 'Resize to Portrait',
            [IngredientFormat.SQUARE]: 'Resize to Square',
          },
          addCaptions: { label: 'Add captions', tooltip: 'Draw the words' },
          multiply: { label: 'Multiply', tooltip: 'Make versions' },
          translate: { label: 'Translate', tooltip: 'Dub the video' },
        },
        handlers: {
          onAddCaptions: vi.fn(),
          onMultiply: vi.fn(),
          onTranslate: vi.fn(),
        },
        ingredient: {
          category: IngredientCategory.VIDEO,
          id: 'video-1',
          status,
        } as IIngredient,
        isVideo: true,
        loadingStates: {},
      });

      expect(actions.some(({ id }) => id === 'translate')).toBe(isOffered);
      expect(actions.some(({ id }) => id === 'multiply')).toBe(isOffered);
      expect(actions.some(({ id }) => id === 'add-captions')).toBe(isOffered);
    },
  );

  it.each([
    [true, ['restore']],
    [false, ['delete']],
  ])('offers restore instead of delete when trashed: %s', (isDeleted, ids) => {
    const actions = QuickActionsConfig.buildGeneratedQuickActions({
      copy: {
        openInEditor: { label: 'Open Editor', tooltip: 'Open in the editor' },
        rename: 'Rename',
        repostVariant: { label: 'Repost variant', tooltip: 'New version' },
        resize: {
          [IngredientFormat.LANDSCAPE]: 'Resize to Landscape',
          [IngredientFormat.PORTRAIT]: 'Resize to Portrait',
          [IngredientFormat.SQUARE]: 'Resize to Square',
        },
        restore: { label: 'Restore', tooltip: 'Restore from Trash' },
        translate: { label: 'Translate', tooltip: 'Dub the video' },
      },
      handlers: { onDelete: vi.fn(), onRestore: vi.fn() },
      ingredient: {
        category: IngredientCategory.IMAGE,
        id: 'image-1',
        isDeleted,
        status: IngredientStatus.GENERATED,
      } as IIngredient,
      isVideo: false,
      loadingStates: {},
    });

    expect(
      actions
        .map(({ id }) => id)
        .filter((id) => id === 'restore' || id === 'delete'),
    ).toEqual(ids);
  });
});
