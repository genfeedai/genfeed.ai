import {
  IngredientCategory,
  IngredientFormat,
  IngredientStatus,
} from '@genfeedai/contracts';
import type { IIngredient } from '@genfeedai/contracts/interfaces';
import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

interface ConfirmDialog {
  children?: unknown;
  isError: boolean;
  label: string;
  message: string;
  onConfirm: () => Promise<void> | void;
}

/** Everything around the hook that keeps state: the API, the screen and the browser. */
const world = vi.hoisted(() => ({
  characterWarning: undefined as string | undefined,
  clipboard: '',
  dialog: undefined as unknown,
  handedOver: [] as unknown[][],
  location: '',
  notices: [] as string[],
  resizes: [] as unknown[],
  resizeResponse: undefined as undefined | (() => Promise<unknown>),
  server: new Map<string, Record<string, unknown>>(),
}));

vi.mock('@hooks/ui/use-storyboard-entry/use-storyboard-entry', () => ({
  useStoryboardEntry: () => ({
    createFromAsset: (asset: unknown) =>
      world.handedOver.push(['storyboard', asset]),
  }),
}));

vi.mock(
  '@hooks/data/personas/use-character-reference-delete-warning/use-character-reference-delete-warning',
  () => ({
    useCharacterReferenceDeleteWarning: () => async (ids: string[]) =>
      world.characterWarning && `${world.characterWarning}: ${ids.join()}`,
  }),
);

vi.mock('@hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: () => async () => ({
    bulkDelete: async ({ ids }: { ids: string[] }) => {
      const deleted = ids.filter((id) => world.server.delete(id));
      const failed = ids.filter((id) => !deleted.includes(id));
      return { deleted, failed, message: `${deleted.length} deleted` };
    },
    patch: async (id: string, patch: Record<string, unknown>) => {
      const stored = world.server.get(id);
      if (!stored) throw new Error('Not found');
      world.server.set(id, { ...stored, ...patch });
    },
    postResize: async (id: string, size: Record<string, number>) => {
      world.resizes.push({ id, ...size });
      return world.resizeResponse?.();
    },
  }),
}));

vi.mock(
  '@genfeedai/contexts/providers/global-modals/global-modals.hooks',
  () => ({
    useConfirmModal: () => ({
      openConfirm: (dialog: unknown) => {
        world.dialog = dialog;
      },
    }),
    usePostModal: () => ({
      openPostBatchModal: (asset: unknown) =>
        world.handedOver.push(['publish', asset]),
    }),
  }),
);

vi.mock('@hooks/navigation/use-org-url', () => ({
  useOrgUrl: () => ({ href: (path: string) => `/default/default${path}` }),
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({
    push: (path: string) => {
      world.location = path;
    },
  }),
}));

vi.mock('@services/content/ingredients.service', () => ({
  IngredientsService: { getInstance: vi.fn() },
}));

vi.mock('@services/ingredients/videos.service', () => ({
  VideosService: { getInstance: vi.fn() },
}));

vi.mock('@services/core/clipboard.service', () => ({
  ClipboardService: {
    getInstance: () => ({
      copyToClipboard: async (text: string) => {
        world.clipboard = text;
      },
    }),
  },
}));

vi.mock('@services/core/logger.service', () => ({
  logger: { error: vi.fn() },
}));

vi.mock('@services/core/notifications.service', () => ({
  NotificationsService: {
    getInstance: () => ({
      error: (text: string) => world.notices.push(`error: ${text}`),
      info: (text: string) => world.notices.push(`info: ${text}`),
      success: (text: string) => world.notices.push(`success: ${text}`),
    }),
  },
}));

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import(
    '../../../../../tests/next-intl.stub'
  );

  return { useTranslations: translateFromCatalog };
});

import {
  type UseStudioPlaygroundAssetActionsParams,
  useStudioPlaygroundAssetActions,
} from './useStudioPlaygroundAssetActions';

const ingredient = {
  category: IngredientCategory.IMAGE,
  id: 'ingredient-1',
  isFavorite: false,
  promptText: 'A clean product photograph',
  status: IngredientStatus.GENERATED,
} as IIngredient;

const FAILED_JOB = {
  createdAt: 1,
  id: 'live-job-1',
  prompt: 'A failed prompt',
  status: IngredientStatus.FAILED,
  type: 'image' as const,
};

/** Renders the hook over a gallery that starts with what the server holds. */
function renderActions(
  overrides: Partial<UseStudioPlaygroundAssetActionsParams> = {},
) {
  const gallery = new Map(world.server);
  const removedCards: string[] = [];
  const screen = { refreshes: 0 };
  const { result } = renderHook(() =>
    useStudioPlaygroundAssetActions({
      onAttachReference: (asset, type) =>
        world.handedOver.push([`composer ${type}`, asset]),
      onDeleted: (id) => removedCards.push(id),
      onInspectIngredient: (asset) => world.handedOver.push(['details', asset]),
      onRefresh: () => {
        screen.refreshes += 1;
      },
      updateAsset: async (id, patch) => {
        if (patch) gallery.set(id, { ...gallery.get(id), ...patch });
        else gallery.delete(id);
      },
      ...overrides,
    }),
  );
  return { gallery, removedCards, result, screen };
}

const openDialog = () => world.dialog as ConfirmDialog;
const confirm = () => act(async () => openDialog().onConfirm());

describe('useStudioPlaygroundAssetActions', () => {
  beforeEach(() => {
    world.characterWarning = undefined;
    world.clipboard = '';
    world.dialog = undefined;
    world.handedOver = [];
    world.location = '';
    world.notices = [];
    world.resizes = [];
    world.resizeResponse = undefined;
    world.server = new Map([
      [ingredient.id, { ...ingredient }],
      ['other', { id: 'other', status: IngredientStatus.GENERATED }],
    ]);
  });

  it('passes the shared transform and recovery owners through unchanged', () => {
    const transformActions = {
      getAvailability: () => ({ isAvailable: true }),
      isExtending: false,
      isUpscaling: false,
      onExtend: vi.fn(),
      onUpscale: vi.fn(),
    };
    const failedRecovery = {
      isRecovering: true,
      onRetryFailedIngredient: vi.fn(),
      onReviewFailedIngredient: vi.fn(),
      retriedIds: ['saved'],
    };

    const { result } = renderActions({ failedRecovery, transformActions });

    expect(result.current.transformActions).toBe(transformActions);
    expect(result.current.failedRecovery).toBe(failedRecovery);
  });

  it('hands a gallery asset to details, publishing, the composer and the storyboard', () => {
    const { result } = renderActions();

    act(() => {
      result.current.onClickIngredient(ingredient);
      result.current.onSeeDetails(ingredient);
      result.current.onPublishIngredient(ingredient);
      result.current.onCreateVariation(ingredient);
      result.current.onConvertToVideo(ingredient);
      result.current.onUseAsVideoReference(ingredient);
    });

    expect(world.handedOver).toEqual([
      ['details', ingredient],
      ['details', ingredient],
      ['publish', ingredient],
      ['composer image', ingredient],
      ['composer video', ingredient],
      ['storyboard', ingredient],
    ]);
  });

  it.each([
    ['video', { category: IngredientCategory.VIDEO }],
    [
      'avatar',
      { category: IngredientCategory.AVATAR, metadataExtension: 'mp4' },
    ],
  ])('opens a %s in the Studio editor', (source, asset) => {
    const { result } = renderActions();

    act(() =>
      result.current.onOpenInEditor({ ...ingredient, ...asset, id: 'clip-1' }),
    );

    expect(world.location).toBe(`/default/default/editor?${source}=clip-1`);
  });

  describe('resize', () => {
    it('requests the format dimensions and refreshes the gallery', async () => {
      const { result, screen } = renderActions();

      await act(async () =>
        result.current.onResize(ingredient, IngredientFormat.SQUARE),
      );

      expect(world.resizes).toEqual([
        { height: 1080, id: ingredient.id, width: 1080 },
      ]);
      expect(screen.refreshes).toBe(1);
      expect(world.notices).toEqual([
        'success: Resizing to square. The result appears here when it is ready.',
      ]);
    });

    it('starts one resize for two clicks, and allows another once it answered', async () => {
      let answer: (value?: unknown) => void = () => undefined;
      world.resizeResponse = () =>
        new Promise((resolve) => {
          answer = resolve;
        });
      const { result } = renderActions();

      let first: Promise<void> | void;
      await act(async () => {
        first = result.current.onResize(ingredient, IngredientFormat.SQUARE);
        await result.current.onResize(ingredient, IngredientFormat.SQUARE);
      });
      expect(world.resizes).toHaveLength(1);

      await act(async () => {
        answer();
        await first;
      });
      world.resizeResponse = undefined;
      await act(async () =>
        result.current.onResize(ingredient, IngredientFormat.SQUARE),
      );
      expect(world.resizes).toHaveLength(2);
    });

    it('reports a failure without refreshing', async () => {
      world.resizeResponse = () => Promise.reject(new Error('queue down'));
      const { result, screen } = renderActions();

      await act(async () =>
        result.current.onResize(ingredient, IngredientFormat.LANDSCAPE),
      );

      expect(screen.refreshes).toBe(0);
      expect(world.notices).toEqual(['error: Failed to resize video']);
    });
  });

  it('copies the prompt', async () => {
    const { result } = renderActions();

    await act(async () => result.current.onCopyPrompt(ingredient));

    expect(world.clipboard).toBe(ingredient.promptText);
  });

  it.each([
    ['onToggleFavorite', { isFavorite: true }],
    ['onMarkValidated', { status: IngredientStatus.VALIDATED }],
    ['onMarkRejected', { status: IngredientStatus.REJECTED }],
    ['onMarkArchived', { status: IngredientStatus.ARCHIVED }],
  ] as const)(
    '%s saves the change and shows it without a refresh',
    async (action, change) => {
      const { gallery, result, screen } = renderActions();

      await act(async () => result.current[action](ingredient));

      expect(world.server.get(ingredient.id)).toMatchObject(change);
      expect(gallery).toEqual(world.server);
      expect(screen.refreshes).toBe(0);
    },
  );

  it('keeps the gallery as it was when a change cannot be saved', async () => {
    const { gallery, result } = renderActions();
    world.server.delete(ingredient.id);

    await act(async () => result.current.onMarkValidated(ingredient));

    expect(gallery.get(ingredient.id)).toEqual(ingredient);
    expect(world.notices).toEqual(['error: Failed to validate asset']);
  });

  describe('removal', () => {
    it('moves an asset to Trash only after confirmation', async () => {
      const { gallery, removedCards, result, screen } = renderActions();

      await act(async () => result.current.onDeleteIngredient(ingredient));
      expect(openDialog()).toMatchObject({
        confirmLabel: 'Move to Trash',
        isError: true,
        label: 'Move to Trash',
        message: 'Move this asset to Trash? You can restore it later.',
      });
      expect(world.server.has(ingredient.id)).toBe(true);

      await confirm();
      expect([...world.server.keys()]).toEqual(['other']);
      expect([...gallery.keys()]).toEqual(['other']);
      expect(removedCards).toEqual([ingredient.id]);
      expect(screen.refreshes).toBe(0);
      expect(world.notices).toEqual(['success: Moved to Trash']);
    });

    it('names the characters that use the asset or generation as a reference', async () => {
      world.characterWarning = 'Reference for @vincent';
      const { result } = renderActions();

      await act(async () => result.current.onDeleteIngredient(ingredient));
      expect(openDialog().children).toBe(
        'Reference for @vincent: ingredient-1',
      );

      await act(async () =>
        result.current.onRemoveGeneration({
          ...FAILED_JOB,
          ingredientId: 'other',
        }),
      );
      expect(openDialog().children).toBe('Reference for @vincent: other');
    });

    it('removes the card of a generation that was never saved', async () => {
      const { removedCards, result } = renderActions();
      const stored = new Map(world.server);

      await act(async () => result.current.onRemoveGeneration(FAILED_JOB));
      await confirm();

      expect(removedCards).toEqual([FAILED_JOB.id]);
      expect(world.server).toEqual(stored);
    });

    it('deletes a saved generation together with its card', async () => {
      const { gallery, removedCards, result } = renderActions();

      await act(async () =>
        result.current.onRemoveGeneration({
          ...FAILED_JOB,
          ingredientId: ingredient.id,
        }),
      );
      await confirm();

      expect([...world.server.keys()]).toEqual(['other']);
      expect([...gallery.keys()]).toEqual(['other']);
      expect(removedCards).toEqual([FAILED_JOB.id]);
    });

    it('keeps the card when the server did not delete the generation', async () => {
      const { removedCards, result } = renderActions();

      await act(async () =>
        result.current.onRemoveGeneration({
          ...FAILED_JOB,
          ingredientId: 'not-on-the-server',
        }),
      );
      await confirm();

      expect(removedCards).toEqual([]);
      expect(world.notices).toEqual(['error: Failed to remove generation']);
    });
  });
});
