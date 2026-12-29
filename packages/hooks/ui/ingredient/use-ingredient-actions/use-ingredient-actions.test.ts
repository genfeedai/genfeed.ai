import { useBrand } from '@genfeedai/contexts/user/brand-context/brand-context';
import {
  AssetCategory,
  IngredientCategory,
  IngredientFormat,
  IngredientStatus,
  ModelCategory,
} from '@genfeedai/contracts';
import { MODEL_KEYS } from '@genfeedai/contracts/constants';
import type { IIngredient } from '@genfeedai/contracts/interfaces';
import { NotificationsService } from '@genfeedai/services/core/notifications.service';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import { useIngredientServices } from '@hooks/data/ingredients/use-ingredient-services/use-ingredient-services';
import { useIngredientActions } from '@hooks/ui/ingredient/use-ingredient-actions/use-ingredient-actions';
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mockUseElements = vi.hoisted(() => vi.fn());
const { mockGetCharacterReferenceWarning, mockOpenConfirm } = vi.hoisted(
  () => ({
    mockGetCharacterReferenceWarning: vi.fn(),
    mockOpenConfirm: vi.fn(),
  }),
);

const { mockCopyToClipboard, mockOpenModal, mockSubscribe } = vi.hoisted(
  () => ({
    mockCopyToClipboard: vi.fn(),
    mockOpenModal: vi.fn(),
    mockSubscribe: vi.fn(
      (
        _event: string,
        _handler: (data: { assetId?: string; status?: string }) => void,
      ) => vi.fn(),
    ),
  }),
);

vi.mock(
  '@genfeedai/contexts/providers/global-modals/global-modals.context',
  () => ({
    useOptionalConfirmModal: () => ({ openConfirm: mockOpenConfirm }),
  }),
);

vi.mock(
  '@hooks/data/personas/use-character-reference-delete-warning/use-character-reference-delete-warning',
  () => ({
    useCharacterReferenceDeleteWarning: () => mockGetCharacterReferenceWarning,
  }),
);

vi.mock('@genfeedai/contexts/user/brand-context/brand-context', () => ({
  useBrand: vi.fn(),
}));

vi.mock('@hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: vi.fn(),
}));

vi.mock('@hooks/data/elements/use-elements/use-elements', () => ({
  useElements: mockUseElements,
}));

vi.mock(
  '@hooks/data/ingredients/use-ingredient-services/use-ingredient-services',
  () => ({
    useIngredientServices: vi.fn(),
  }),
);

vi.mock('@hooks/utils/use-socket-manager/use-socket-manager', () => ({
  useSocketManager: vi.fn(() => ({
    subscribe: mockSubscribe,
  })),
}));

vi.mock('@hooks/navigation/use-org-url', () => ({
  useOrgUrl: vi.fn(() => ({ href: (path: string) => `/acme${path}` })),
}));

vi.mock('@genfeedai/services/core/clipboard.service', () => ({
  ClipboardService: {
    getInstance: vi.fn(() => ({ copyToClipboard: mockCopyToClipboard })),
  },
}));

vi.mock('@genfeedai/services/core/environment.service', () => ({
  EnvironmentService: {
    apps: { app: 'https://app.test' },
  },
}));

vi.mock('@helpers/ui/modal/modal.helper', () => ({
  openModal: (...args: unknown[]) => mockOpenModal(...args),
}));

vi.mock('@genfeedai/services/core/logger.service', () => ({
  logger: {
    debug: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
  },
}));

vi.mock('@genfeedai/services/core/notifications.service', () => ({
  NotificationsService: {
    getInstance: vi.fn(),
  },
}));

vi.mock('@genfeedai/utils/media/ingredient-type.util', () => ({
  getIngredientExtension: vi.fn((ingredient) => {
    if (ingredient.category === IngredientCategory.VIDEO) {
      return 'mp4';
    }
    if (ingredient.category === IngredientCategory.IMAGE) {
      return 'jpg';
    }
    return 'unknown';
  }),
  isImageIngredient: vi.fn(
    (ingredient) => ingredient.category === IngredientCategory.IMAGE,
  ),
  isVideoIngredient: vi.fn(
    (ingredient: IIngredient) =>
      ingredient.category === IngredientCategory.VIDEO,
  ),
}));

vi.mock('@hooks/ui/ingredient/use-enhance-upscale/use-enhance-upscale', () => ({
  useEnhanceUpscale: vi.fn(
    ({ getImagesService, getVideosService, onRefresh }) => ({
      clearUpscaleConfirm: vi.fn(),
      executeUpscale: vi.fn(),
      handleEnhance: vi.fn(),
      handleUpscale: async (ingredient: IIngredient) => {
        try {
          if (ingredient.category === IngredientCategory.VIDEO) {
            const service = await getVideosService();
            await service.postUpscale(ingredient.id, {
              targetFps: 30,
              targetResolution: '1080p',
            });
          }

          if (ingredient.category === IngredientCategory.IMAGE) {
            const service = await getImagesService();
            await service.postUpscale(ingredient.id, {
              enhanceModel: 'High Fidelity V2',
              faceEnhancement: true,
              subjectDetection: 'Foreground',
              upscaleFactor: '4x',
            });
          }

          await onRefresh?.();
        } catch (_error) {
          NotificationsService.getInstance().error(
            'Failed to upscale ingredient',
          );
        }
      },
      upscaleConfirmData: null,
      upscaleConfirmMessage: '',
    }),
  ),
}));

describe('useIngredientActions', () => {
  const mockVideoIngredient: IIngredient = {
    category: IngredientCategory.VIDEO,
    id: 'ingredient-1',
    ingredientUrl: 'https://example.com/video.mp4',
    metadata: { label: 'Test Video' },
    status: IngredientStatus.VALIDATED,
  } as IIngredient;

  const mockImageIngredient: IIngredient = {
    category: IngredientCategory.IMAGE,
    id: 'ingredient-2',
    ingredientUrl: 'https://example.com/image.jpg',
    metadata: { label: 'Test Image' },
    status: IngredientStatus.VALIDATED,
  } as IIngredient;

  let mockIngredientsService: {
    downloadOriginal: ReturnType<typeof vi.fn>;
    patch: ReturnType<typeof vi.fn>;
    postClone: ReturnType<typeof vi.fn>;
    vote: ReturnType<typeof vi.fn>;
    unvote: ReturnType<typeof vi.fn>;
    bulkRestore: ReturnType<typeof vi.fn>;
    delete: ReturnType<typeof vi.fn>;
  };
  let mockVideosService: {
    postUpscale: ReturnType<typeof vi.fn>;
    postExtend: ReturnType<typeof vi.fn>;
    postReverse: ReturnType<typeof vi.fn>;
    postMirror: ReturnType<typeof vi.fn>;
    postGif: ReturnType<typeof vi.fn>;
    postReframe: ReturnType<typeof vi.fn>;
    postCaptions: ReturnType<typeof vi.fn>;
    post: ReturnType<typeof vi.fn>;
  };
  let mockImagesService: {
    postUpscale: ReturnType<typeof vi.fn>;
  };
  let mockGifsService: {
    post: ReturnType<typeof vi.fn>;
  };
  let mockAssetsService: {
    postFromIngredient: ReturnType<typeof vi.fn>;
  };
  let mockGetIngredientsService: ReturnType<typeof vi.fn>;
  let mockGetVideosService: ReturnType<typeof vi.fn>;
  let mockGetImagesService: ReturnType<typeof vi.fn>;
  let mockGetGifsService: ReturnType<typeof vi.fn>;
  let mockGetAssetsService: ReturnType<typeof vi.fn>;
  let mockNotificationsService: {
    success: ReturnType<typeof vi.fn>;
    error: ReturnType<typeof vi.fn>;
  };

  beforeEach(() => {
    vi.clearAllMocks();
    mockUseElements.mockReturnValue({ videoModels: [] });
    mockGetCharacterReferenceWarning.mockResolvedValue(undefined);

    mockIngredientsService = {
      bulkRestore: vi.fn().mockResolvedValue({
        failed: [],
        restored: ['ingredient-1'],
      }),
      delete: vi.fn().mockResolvedValue(undefined),
      downloadOriginal: vi.fn().mockResolvedValue(undefined),
      patch: vi.fn().mockResolvedValue(undefined),
      postClone: vi.fn().mockResolvedValue(undefined),
      vote: vi.fn().mockResolvedValue(undefined),
      unvote: vi.fn().mockResolvedValue(undefined),
    };

    mockVideosService = {
      postExtend: vi.fn().mockResolvedValue({ id: 'extension-workflow' }),
      post: vi.fn().mockResolvedValue(undefined),
      postCaptions: vi.fn().mockResolvedValue(undefined),
      postGif: vi.fn().mockResolvedValue(undefined),
      postMirror: vi.fn().mockResolvedValue(undefined),
      postReframe: vi.fn().mockResolvedValue(undefined),
      postReverse: vi.fn().mockResolvedValue(undefined),
      postUpscale: vi.fn().mockResolvedValue(undefined),
    };

    mockImagesService = {
      postUpscale: vi.fn().mockResolvedValue(undefined),
    };

    mockGifsService = {
      post: vi.fn().mockResolvedValue(undefined),
    };

    mockAssetsService = {
      postFromIngredient: vi.fn().mockResolvedValue({ id: 'asset-1' }),
    };

    mockGetIngredientsService = vi
      .fn()
      .mockResolvedValue(mockIngredientsService);
    mockGetVideosService = vi.fn().mockResolvedValue(mockVideosService);
    mockGetImagesService = vi.fn().mockResolvedValue(mockImagesService);
    mockGetGifsService = vi.fn().mockResolvedValue(mockGifsService);
    mockGetAssetsService = vi.fn().mockResolvedValue(mockAssetsService);

    mockNotificationsService = {
      error: vi.fn(),
      success: vi.fn(),
    };

    (useBrand as ReturnType<typeof vi.fn>).mockReturnValue({
      brandId: 'brand-1',
    });

    (useIngredientServices as ReturnType<typeof vi.fn>).mockReturnValue({
      getGifsService: mockGetGifsService,
      getImagesService: mockGetImagesService,
      getIngredientsService: mockGetIngredientsService,
      getVideosService: mockGetVideosService,
    });

    (useAuthedService as ReturnType<typeof vi.fn>).mockReturnValue(
      mockGetAssetsService,
    );

    (
      NotificationsService.getInstance as ReturnType<typeof vi.fn>
    ).mockReturnValue(mockNotificationsService);
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  describe('video extension admission', () => {
    const model = {
      key: MODEL_KEYS.REPLICATE_GOOGLE_VEO_3_1,
      label: 'Veo',
      cost: 10,
      category: ModelCategory.VIDEO,
      maxOutputs: 1,
      maxReferences: 1,
      durations: [5, 8],
      defaultDuration: 8,
    };
    const selection = {
      model: model.key,
      duration: 8,
      cost: 11,
      prompt: 'Continue the scene.',
    };

    it.each([
      { ...model, durations: undefined },
      { ...model, durations: [] },
      { ...model, durations: [4.5] },
      { ...model, cost: undefined },
      { ...model, cost: Number.NaN },
      { ...model, maxReferences: 0 },
      { ...model, pricingType: 'per-second', costPerUnit: undefined },
    ])(
      'blocks unavailable extension support or prices (%j)',
      async (unavailable) => {
        mockUseElements.mockReturnValue({ videoModels: [unavailable] });
        const { result } = renderHook(() => useIngredientActions());
        act(() => {
          result.current.handlers.handleExtend(mockVideoIngredient);
        });
        expect(result.current.extendConfirmData).toBeNull();
        expect(mockNotificationsService.error).toHaveBeenCalledWith(
          expect.stringContaining('support or pricing unavailable'),
        );
        expect(mockGetVideosService).not.toHaveBeenCalled();
      },
    );

    it.each([
      { ...selection, duration: 12 },
      { ...selection, model: 'unknown' },
      { ...selection, cost: 0 },
      { ...selection, cost: Number.NaN },
      { ...selection, prompt: '  ' },
    ])('rejects an altered selection (%j)', async (altered) => {
      mockUseElements.mockReturnValue({ videoModels: [model] });
      const { result } = renderHook(() => useIngredientActions());
      act(() => {
        result.current.handlers.handleExtend(mockVideoIngredient);
      });
      await act(async () => {
        await result.current.executeExtend(altered);
      });
      expect(mockGetVideosService).not.toHaveBeenCalled();
      expect(result.current.extendConfirmData?.ingredient.id).toBe(
        mockVideoIngredient.id,
      );
    });

    it.each(['model', 'price', 'duration', 'brand'] as const)(
      'rechecks changed %s metadata before dispatch',
      async (change) => {
        mockUseElements.mockReturnValue({ videoModels: [model] });
        const { result, rerender } = renderHook(() => useIngredientActions());
        act(() => {
          result.current.handlers.handleExtend(mockVideoIngredient);
        });
        if (change === 'brand')
          (useBrand as ReturnType<typeof vi.fn>).mockReturnValue({
            brandId: 'brand-2',
          });
        else
          mockUseElements.mockReturnValue({
            videoModels:
              change === 'model'
                ? []
                : [
                    change === 'price'
                      ? { ...model, cost: 12 }
                      : { ...model, durations: [5] },
                  ],
          });
        rerender();
        await act(async () => {
          await result.current.executeExtend(selection);
        });
        expect(mockGetVideosService).not.toHaveBeenCalled();
        expect(mockVideosService.postExtend).not.toHaveBeenCalled();
      },
    );

    it('does not refresh a new actor scope when an accepted extension finishes late', async () => {
      mockUseElements.mockReturnValue({ videoModels: [model] });
      let resolveOutput: ((value: { id: string }) => void) | undefined;
      mockVideosService.postExtend.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveOutput = resolve;
          }),
      );
      const onRefresh = vi.fn();
      const { result, rerender } = renderHook(
        ({ scopeKey }) => useIngredientActions({ scopeKey, onRefresh }),
        {
          initialProps: { scopeKey: 'org:brand:actor:session-1' },
        },
      );
      act(() => {
        result.current.handlers.handleExtend(mockVideoIngredient);
      });
      let pending: Promise<void> | undefined;
      await act(async () => {
        pending = result.current.executeExtend(selection);
      });
      expect(mockVideosService.postExtend).toHaveBeenCalledTimes(1);
      expect(result.current.extendingSourceId).toBe(mockVideoIngredient.id);
      rerender({ scopeKey: 'org:brand:actor:session-2' });
      expect(result.current.extendingSourceId).toBeUndefined();
      await act(async () => {
        resolveOutput?.({ id: 'separate-child' });
        await pending;
      });
      expect(onRefresh).not.toHaveBeenCalled();
    });

    it('rejects extension dispatch after the actor scope changes during service acquisition', async () => {
      mockUseElements.mockReturnValue({ videoModels: [model] });
      let resolve: ((service: typeof mockVideosService) => void) | undefined;
      mockGetVideosService.mockImplementationOnce(
        () =>
          new Promise((done) => {
            resolve = done;
          }),
      );
      const { result, rerender } = renderHook(
        ({ scopeKey }) => useIngredientActions({ scopeKey }),
        {
          initialProps: { scopeKey: 'org:brand:actor:session-1' },
        },
      );
      act(() => {
        result.current.handlers.handleExtend(mockVideoIngredient);
      });
      let pending: Promise<void> | undefined;
      act(() => {
        pending = result.current.executeExtend(selection);
      });
      rerender({ scopeKey: 'org:brand:actor:session-2' });
      await act(async () => {
        resolve?.(mockVideosService);
        await pending;
      });
      expect(mockVideosService.postExtend).not.toHaveBeenCalled();
    });

    it('consumes one confirmation and snapshots source/settings across asynchronous lookup', async () => {
      mockUseElements.mockReturnValue({ videoModels: [model] });
      let resolve: ((service: typeof mockVideosService) => void) | undefined;
      mockGetVideosService.mockImplementationOnce(
        () =>
          new Promise((done) => {
            resolve = done;
          }),
      );
      const { result } = renderHook(() => useIngredientActions());
      const source = { ...mockVideoIngredient };
      const selected = { ...selection };
      act(() => {
        result.current.handlers.handleExtend(source);
      });
      const execute = result.current.executeExtend;
      source.id = 'changed-source';
      let request: Promise<void> | undefined;
      await act(async () => {
        request = execute(selected);
        await execute(selected);
        result.current.handlers.handleExtend({
          ...mockVideoIngredient,
          id: 'other-source',
        });
      });
      expect(result.current.extendingSourceId).toBe(mockVideoIngredient.id);
      selected.duration = 5;
      await act(async () => {
        resolve?.(mockVideosService);
        await request;
      });
      expect(result.current.extendingSourceId).toBeUndefined();
      await act(async () => {
        await execute(selection);
      });
      expect(mockVideosService.postExtend).toHaveBeenCalledTimes(1);
      expect(mockVideosService.postExtend).toHaveBeenCalledWith(
        mockVideoIngredient.id,
        {
          model: model.key,
          duration: 8,
          prompt: selection.prompt,
        },
      );
    });

    it.each(['model', 'unmount'] as const)(
      'blocks dispatch if %s changes while service lookup is pending',
      async (change) => {
        mockUseElements.mockReturnValue({ videoModels: [model] });
        let resolve: ((service: typeof mockVideosService) => void) | undefined;
        mockGetVideosService.mockImplementationOnce(
          () =>
            new Promise((done) => {
              resolve = done;
            }),
        );
        const { result, rerender, unmount } = renderHook(() =>
          useIngredientActions(),
        );
        act(() => {
          result.current.handlers.handleExtend(mockVideoIngredient);
        });
        let request: Promise<void> | undefined;
        act(() => {
          request = result.current.executeExtend(selection);
        });
        if (change === 'unmount') unmount();
        else {
          mockUseElements.mockReturnValue({ videoModels: [] });
          rerender();
        }
        await act(async () => {
          resolve?.(mockVideosService);
          await request;
        });
        expect(mockVideosService.postExtend).not.toHaveBeenCalled();
      },
    );

    it('does not dispatch a dismissed confirmation', async () => {
      mockUseElements.mockReturnValue({ videoModels: [model] });
      const { result } = renderHook(() => useIngredientActions());
      act(() => {
        result.current.handlers.handleExtend(mockVideoIngredient);
      });
      const execute = result.current.executeExtend;
      act(() => {
        result.current.clearExtendConfirm();
      });
      await act(async () => {
        await execute(selection);
      });
      expect(mockGetVideosService).not.toHaveBeenCalled();
    });
  });

  describe('initialization', () => {
    it('should initialize with default state', () => {
      const { result } = renderHook(() => useIngredientActions());

      expect(result.current.showActions).toBe(false);
      expect(result.current.actionStates.isPublishing).toBe(false);
      expect(result.current.actionStates.isUpscaling).toBe(false);
      expect(result.current.loadingStates.isPublishing).toBe(false);
    });

    it('should initialize with initialPortraiting state', () => {
      const { result } = renderHook(() =>
        useIngredientActions({ initialPortraiting: true }),
      );

      expect(result.current.actionStates.isPortraiting).toBe(true);
    });

    it('should initialize with initialGeneratingCaptions state', () => {
      const { result } = renderHook(() =>
        useIngredientActions({ initialGeneratingCaptions: true }),
      );

      expect(result.current.actionStates.isGeneratingCaptions).toBe(true);
    });
  });

  describe('handlePublish', () => {
    it('should call onPublishIngredient callback', () => {
      const onPublishIngredient = vi.fn();
      const { result } = renderHook(() =>
        useIngredientActions({ onPublishIngredient }),
      );

      act(() => {
        result.current.handlers.handlePublish(mockVideoIngredient);
      });

      expect(onPublishIngredient).toHaveBeenCalledWith(mockVideoIngredient);
    });
  });

  describe('handleMarkArchived', () => {
    it('notifies the list owner of the archived asset without resetting its rows', async () => {
      const onArchived = vi.fn();
      const onRefresh = vi.fn();
      const { result } = renderHook(() =>
        useIngredientActions({ onArchived, onRefresh }),
      );
      await act(async () =>
        result.current.handlers.handleMarkArchived(mockVideoIngredient),
      );
      expect(onArchived).toHaveBeenCalledWith(mockVideoIngredient);
      expect(onRefresh).not.toHaveBeenCalled();
    });

    it('should archive ingredient successfully', async () => {
      const onRefresh = vi.fn();
      const { result } = renderHook(() => useIngredientActions({ onRefresh }));

      await act(async () => {
        await result.current.handlers.handleMarkArchived(mockVideoIngredient);
      });

      expect(mockIngredientsService.patch).toHaveBeenCalledWith(
        'ingredient-1',
        { status: IngredientStatus.ARCHIVED },
      );
      expect(onRefresh).toHaveBeenCalled();
      expect(result.current.actionStates.isMarkingArchived).toBe(false);
    });

    it('should not update if already archived', async () => {
      const archivedIngredient = {
        ...mockVideoIngredient,
        status: IngredientStatus.ARCHIVED,
      };
      const { result } = renderHook(() => useIngredientActions());

      await act(async () => {
        await result.current.handlers.handleMarkArchived(archivedIngredient);
      });

      expect(mockIngredientsService.patch).not.toHaveBeenCalled();
    });

    it('should handle errors', async () => {
      const error = new Error('Failed to archive');
      mockIngredientsService.patch.mockRejectedValue(error);
      const { result } = renderHook(() => useIngredientActions());

      await act(async () => {
        await result.current.handlers.handleMarkArchived(mockVideoIngredient);
      });

      expect(mockNotificationsService.error).toHaveBeenCalledWith(
        'Failed to archive ingredient',
      );
      expect(result.current.actionStates.isMarkingArchived).toBe(false);
    });
  });

  describe('handleMarkValidated', () => {
    it('should validate ingredient successfully', async () => {
      const onRefresh = vi.fn();
      const unvalidatedIngredient = {
        ...mockVideoIngredient,
        status: IngredientStatus.GENERATED,
      };
      const { result } = renderHook(() => useIngredientActions({ onRefresh }));

      await act(async () => {
        await result.current.handlers.handleMarkValidated(
          unvalidatedIngredient,
        );
      });

      expect(mockIngredientsService.patch).toHaveBeenCalledWith(
        'ingredient-1',
        { status: IngredientStatus.VALIDATED },
      );
      expect(onRefresh).toHaveBeenCalled();
    });

    it('should not update if already validated', async () => {
      const { result } = renderHook(() => useIngredientActions());

      await act(async () => {
        await result.current.handlers.handleMarkValidated(mockVideoIngredient);
      });

      expect(mockIngredientsService.patch).not.toHaveBeenCalled();
    });
  });

  describe('handleMarkRejected', () => {
    it('should reject ingredient successfully', async () => {
      const onRefresh = vi.fn();
      const { result } = renderHook(() => useIngredientActions({ onRefresh }));

      await act(async () => {
        await result.current.handlers.handleMarkRejected(mockVideoIngredient);
      });

      expect(mockIngredientsService.patch).toHaveBeenCalledWith(
        'ingredient-1',
        { status: IngredientStatus.REJECTED },
      );
      expect(onRefresh).toHaveBeenCalled();
    });
  });

  describe('handleUpscale', () => {
    it('should upscale video ingredient', async () => {
      const onRefresh = vi.fn();
      const { result } = renderHook(() => useIngredientActions({ onRefresh }));

      await act(async () => {
        await result.current.handlers.handleUpscale(mockVideoIngredient);
      });

      expect(mockVideosService.postUpscale).toHaveBeenCalledWith(
        'ingredient-1',
        {
          targetFps: 30,
          targetResolution: '1080p',
        },
      );
      expect(onRefresh).toHaveBeenCalled();
      expect(result.current.actionStates.isUpscaling).toBe(false);
    });

    it('should upscale image ingredient', async () => {
      const onRefresh = vi.fn();
      const { result } = renderHook(() => useIngredientActions({ onRefresh }));

      await act(async () => {
        await result.current.handlers.handleUpscale(mockImageIngredient);
      });

      expect(mockImagesService.postUpscale).toHaveBeenCalledWith(
        'ingredient-2',
        {
          enhanceModel: 'High Fidelity V2',
          faceEnhancement: true,
          subjectDetection: 'Foreground',
          upscaleFactor: '4x',
        },
      );
    });

    it('should handle errors', async () => {
      const error = new Error('Upscale failed');
      mockVideosService.postUpscale.mockRejectedValue(error);
      const { result } = renderHook(() => useIngredientActions());

      await act(async () => {
        await result.current.handlers.handleUpscale(mockVideoIngredient);
      });

      expect(mockNotificationsService.error).toHaveBeenCalledWith(
        'Failed to upscale ingredient',
      );
    });
  });

  describe('handleClone', () => {
    it('should clone ingredient successfully', async () => {
      const onRefresh = vi.fn();
      const { result } = renderHook(() => useIngredientActions({ onRefresh }));

      await act(async () => {
        await result.current.handlers.handleClone(mockVideoIngredient);
      });

      expect(mockIngredientsService.postClone).toHaveBeenCalledWith(
        'ingredient-1',
      );
      expect(onRefresh).toHaveBeenCalled();
    });
  });

  describe('handleReverse', () => {
    it('should reverse video successfully', async () => {
      const onRefresh = vi.fn();
      const { result } = renderHook(() => useIngredientActions({ onRefresh }));

      await act(async () => {
        await result.current.handlers.handleReverse(mockVideoIngredient);
      });

      expect(mockVideosService.postReverse).toHaveBeenCalledWith(
        'ingredient-1',
      );
      expect(onRefresh).toHaveBeenCalled();
    });

    it('should show error for non-video ingredient', async () => {
      const { result } = renderHook(() => useIngredientActions());

      await act(async () => {
        await result.current.handlers.handleReverse(mockImageIngredient);
      });

      expect(mockNotificationsService.error).toHaveBeenCalledWith(
        'Can only reverse videos',
      );
      expect(mockVideosService.postReverse).not.toHaveBeenCalled();
    });
  });

  describe('handleMirror', () => {
    it('should mirror video successfully', async () => {
      const onRefresh = vi.fn();
      const { result } = renderHook(() => useIngredientActions({ onRefresh }));

      await act(async () => {
        await result.current.handlers.handleMirror(mockVideoIngredient);
      });

      expect(mockVideosService.postMirror).toHaveBeenCalledWith('ingredient-1');
      expect(onRefresh).toHaveBeenCalled();
    });
  });

  describe('handlePortrait', () => {
    it('should convert video to portrait', async () => {
      const onRefresh = vi.fn();
      const { result } = renderHook(() => useIngredientActions({ onRefresh }));

      await act(async () => {
        await result.current.handlers.handlePortrait(mockVideoIngredient);
      });

      expect(mockVideosService.postReframe).toHaveBeenCalledWith(
        'ingredient-1',
        { format: IngredientFormat.PORTRAIT },
      );
      expect(onRefresh).toHaveBeenCalled();
    });
  });

  describe('handleDownload', () => {
    it('should download the original through a fresh grant', async () => {
      const { result } = renderHook(() => useIngredientActions());

      await act(async () => {
        await result.current.handlers.handleDownload(mockVideoIngredient);
      });

      expect(mockIngredientsService.downloadOriginal).toHaveBeenCalledWith(
        mockVideoIngredient,
      );
      expect(mockNotificationsService.success).toHaveBeenCalledWith(
        'Download started',
      );
    });

    it('should show an error when the original grant is refused', async () => {
      mockIngredientsService.downloadOriginal.mockRejectedValue(
        new Error('grant refused'),
      );
      const { result } = renderHook(() => useIngredientActions());

      await act(async () => {
        await result.current.handlers.handleDownload(mockVideoIngredient);
      });

      expect(mockNotificationsService.error).toHaveBeenCalledWith(
        'Download failed',
      );
      expect(mockNotificationsService.success).not.toHaveBeenCalled();
    });
  });

  describe('handleConvertToGif', () => {
    it('should convert video to GIF', async () => {
      const onRefresh = vi.fn();
      const { result } = renderHook(() => useIngredientActions({ onRefresh }));

      await act(async () => {
        await result.current.handlers.handleConvertToGif(mockVideoIngredient);
      });

      expect(mockVideosService.postGif).toHaveBeenCalledWith('ingredient-1');
      expect(onRefresh).toHaveBeenCalled();
    });
  });

  describe('handleVote', () => {
    it('should vote on ingredient', async () => {
      const ingredient = {
        ...mockVideoIngredient,
        hasVoted: false,
        totalVotes: 5,
      };
      const { result } = renderHook(() => useIngredientActions());

      await act(async () => {
        await result.current.handlers.handleVote(ingredient);
      });

      expect(mockIngredientsService.vote).toHaveBeenCalledWith('ingredient-1');
      expect(mockIngredientsService.unvote).not.toHaveBeenCalled();
      expect(mockNotificationsService.success).toHaveBeenCalledWith(
        'Voted successfully',
      );
    });

    it('should unvote on ingredient', async () => {
      const ingredient = {
        ...mockVideoIngredient,
        hasVoted: true,
        totalVotes: 5,
      };
      const { result } = renderHook(() => useIngredientActions());

      await act(async () => {
        await result.current.handlers.handleVote(ingredient);
      });

      expect(mockIngredientsService.unvote).toHaveBeenCalledWith(
        'ingredient-1',
      );
      expect(mockIngredientsService.vote).not.toHaveBeenCalled();
    });
  });

  describe('handleGenerateCaptions', () => {
    it('should generate captions for video', async () => {
      const onRefresh = vi.fn();
      const { result } = renderHook(() => useIngredientActions({ onRefresh }));

      await act(async () => {
        await result.current.handlers.handleGenerateCaptions(
          mockVideoIngredient,
        );
      });

      expect(mockVideosService.postCaptions).toHaveBeenCalledWith(
        'ingredient-1',
        'captions',
      );
      expect(onRefresh).toHaveBeenCalled();
    });
  });

  describe('handleSetAsLogo', () => {
    it('should set image as logo', async () => {
      const onRefresh = vi.fn();
      const { result } = renderHook(() => useIngredientActions({ onRefresh }));

      await act(async () => {
        await result.current.handlers.handleSetAsLogo(mockImageIngredient);
      });

      expect(mockAssetsService.postFromIngredient).toHaveBeenCalledWith({
        category: AssetCategory.LOGO,
        ingredientId: 'ingredient-2',
        parentId: 'brand-1',
      });
      expect(onRefresh).toHaveBeenCalled();
    });

    it('should show error if no brand selected', async () => {
      (useBrand as ReturnType<typeof vi.fn>).mockReturnValue({
        brandId: null,
      });
      const { result } = renderHook(() => useIngredientActions());

      await act(async () => {
        await result.current.handlers.handleSetAsLogo(mockImageIngredient);
      });

      expect(mockNotificationsService.error).toHaveBeenCalledWith(
        'No brand selected',
      );
    });
  });

  describe('handleSetAsBanner', () => {
    it('should set image as banner', async () => {
      const onRefresh = vi.fn();
      const { result } = renderHook(() => useIngredientActions({ onRefresh }));

      await act(async () => {
        await result.current.handlers.handleSetAsBanner(mockImageIngredient);
      });

      expect(mockAssetsService.postFromIngredient).toHaveBeenCalledWith({
        category: AssetCategory.BANNER,
        ingredientId: 'ingredient-2',
        parentId: 'brand-1',
      });
      expect(onRefresh).toHaveBeenCalled();
    });
  });

  describe('handleDelete', () => {
    it('should call onDeleteIngredient callback', async () => {
      const onDeleteIngredient = vi.fn().mockResolvedValue(undefined);
      const { result } = renderHook(() =>
        useIngredientActions({ onDeleteIngredient }),
      );

      await act(async () => {
        await result.current.handlers.handleDelete(mockVideoIngredient);
      });

      expect(onDeleteIngredient).toHaveBeenCalledWith(mockVideoIngredient);
    });

    it('should show success message if no callback provided', async () => {
      const { result } = renderHook(() => useIngredientActions());

      await act(async () => {
        await result.current.handlers.handleDelete(mockVideoIngredient);
      });

      expect(mockIngredientsService.delete).toHaveBeenCalledWith(
        'ingredient-1',
      );
      expect(mockNotificationsService.success).toHaveBeenCalledWith(
        'Ingredient deleted successfully',
      );
      expect(mockOpenConfirm).not.toHaveBeenCalled();
    });

    it('names the trashed asset to onDeleted in place of a bare refresh', async () => {
      const onDeleted = vi.fn();
      const onRefresh = vi.fn();
      const { result } = renderHook(() =>
        useIngredientActions({ onDeleted, onRefresh }),
      );

      await act(async () => {
        await result.current.handlers.handleDelete(mockVideoIngredient);
      });

      expect(onDeleted).toHaveBeenCalledWith(mockVideoIngredient);
      expect(onRefresh).not.toHaveBeenCalled();
    });

    it('names the restored asset to onRestored in place of a bare refresh', async () => {
      const onRefresh = vi.fn();
      const onRestored = vi.fn();
      const { result } = renderHook(() =>
        useIngredientActions({ onRefresh, onRestored }),
      );

      await act(async () => {
        await result.current.handlers.handleRestore(mockVideoIngredient);
      });

      expect(mockIngredientsService.bulkRestore).toHaveBeenCalledWith([
        'ingredient-1',
      ]);
      expect(onRestored).toHaveBeenCalledWith(mockVideoIngredient);
      expect(onRefresh).not.toHaveBeenCalled();
    });

    it.each([
      [
        'the API refuses the asset',
        () => Promise.resolve({ failed: ['ingredient-1'], restored: [] }),
      ],
      ['the request fails', () => Promise.reject(new Error('nope'))],
    ])('reports an error and stays put when %s', async (_case, respond) => {
      const onRestored = vi.fn();
      mockIngredientsService.bulkRestore.mockImplementation(respond);
      const { result } = renderHook(() => useIngredientActions({ onRestored }));

      await act(async () => {
        await result.current.handlers.handleRestore(mockVideoIngredient);
      });

      expect(onRestored).not.toHaveBeenCalled();
      expect(mockNotificationsService.error).toHaveBeenCalled();
      expect(mockNotificationsService.success).not.toHaveBeenCalled();
    });

    it('keeps onDeleted silent when the asset could not be trashed', async () => {
      const onDeleted = vi.fn();
      mockIngredientsService.delete.mockRejectedValue(new Error('nope'));
      const { result } = renderHook(() => useIngredientActions({ onDeleted }));

      await act(async () => {
        await result.current.handlers.handleDelete(mockVideoIngredient);
      });

      expect(onDeleted).not.toHaveBeenCalled();
    });

    it('asks first when a character uses the asset as a reference', async () => {
      const warning = 'Reference for @vincent';
      mockGetCharacterReferenceWarning.mockResolvedValue(warning);
      const { result } = renderHook(() => useIngredientActions());

      await act(async () => {
        await result.current.handlers.handleDelete(mockVideoIngredient);
      });

      expect(mockGetCharacterReferenceWarning).toHaveBeenCalledWith([
        'ingredient-1',
      ]);
      expect(mockIngredientsService.delete).not.toHaveBeenCalled();
      expect(mockOpenConfirm).toHaveBeenCalledWith(
        expect.objectContaining({ children: warning, isError: true }),
      );

      await act(async () => {
        await mockOpenConfirm.mock.calls[0][0].onConfirm();
      });

      expect(mockIngredientsService.delete).toHaveBeenCalledWith(
        'ingredient-1',
      );
    });
  });

  describe('showActions state', () => {
    it('should update showActions state', () => {
      const { result } = renderHook(() => useIngredientActions());

      act(() => {
        result.current.setShowActions(true);
      });

      expect(result.current.showActions).toBe(true);
    });
  });

  describe('handleSquare and handleLandscape', () => {
    it('reframes a video to square', async () => {
      const { result } = renderHook(() => useIngredientActions());

      await act(async () => {
        await result.current.handlers.handleSquare(mockVideoIngredient);
      });

      expect(mockVideosService.postReframe).toHaveBeenCalledWith(
        'ingredient-1',
        { format: IngredientFormat.SQUARE },
      );
    });

    it('reframes an image to landscape via the images service', async () => {
      const mockImagesReframe = vi.fn().mockResolvedValue(undefined);
      mockGetImagesService.mockResolvedValue({
        postReframe: mockImagesReframe,
        postUpscale: vi.fn(),
      });
      const { result } = renderHook(() => useIngredientActions());

      await act(async () => {
        await result.current.handlers.handleLandscape(mockImageIngredient);
      });

      expect(mockImagesReframe).toHaveBeenCalledWith('ingredient-2', {
        format: IngredientFormat.LANDSCAPE,
      });
    });
  });

  describe('handleConvertToVideo', () => {
    it('delegates to the onConvertToVideo callback', async () => {
      const onConvertToVideo = vi.fn();
      const { result } = renderHook(() =>
        useIngredientActions({ onConvertToVideo }),
      );

      await act(async () => {
        await result.current.handlers.handleConvertToVideo(mockImageIngredient);
      });

      expect(onConvertToVideo).toHaveBeenCalledWith(mockImageIngredient);
    });

    it('rejects non-image ingredients without a callback', async () => {
      const { result } = renderHook(() => useIngredientActions());

      await act(async () => {
        await result.current.handlers.handleConvertToVideo(mockVideoIngredient);
      });

      expect(mockNotificationsService.error).toHaveBeenCalledWith(
        'Can only convert images to video',
      );
    });

    it('reports missing configuration for images without a callback', async () => {
      const { result } = renderHook(() => useIngredientActions());

      await act(async () => {
        await result.current.handlers.handleConvertToVideo(mockImageIngredient);
      });

      expect(mockNotificationsService.error).toHaveBeenCalledWith(
        'Conversion not configured. Please contact support.',
      );
    });
  });

  describe('handleUseAsVideoReference', () => {
    it('delegates to the onUseAsVideoReference callback', async () => {
      const onUseAsVideoReference = vi.fn();
      const { result } = renderHook(() =>
        useIngredientActions({ onUseAsVideoReference }),
      );

      await act(async () => {
        await result.current.handlers.handleUseAsVideoReference(
          mockImageIngredient,
        );
      });

      expect(onUseAsVideoReference).toHaveBeenCalledWith(mockImageIngredient);
    });

    it('rejects non-image ingredients without a callback', async () => {
      const { result } = renderHook(() => useIngredientActions());

      await act(async () => {
        await result.current.handlers.handleUseAsVideoReference(
          mockVideoIngredient,
        );
      });

      expect(mockNotificationsService.error).toHaveBeenCalledWith(
        'Can only use images as video reference',
      );
    });
  });

  describe('handleAddTextOverlay', () => {
    it('opens the text overlay modal for videos', async () => {
      const { result } = renderHook(() => useIngredientActions());

      await act(async () => {
        await result.current.handlers.handleAddTextOverlay(mockVideoIngredient);
      });

      expect(mockOpenModal).toHaveBeenCalled();
    });

    it('rejects non-video ingredients', async () => {
      const { result } = renderHook(() => useIngredientActions());

      await act(async () => {
        await result.current.handlers.handleAddTextOverlay(mockImageIngredient);
      });

      expect(mockNotificationsService.error).toHaveBeenCalledWith(
        'Can only add text overlay to videos',
      );
      expect(mockOpenModal).not.toHaveBeenCalled();
    });
  });

  describe('handleShare', () => {
    it('delegates to the onShare callback', async () => {
      const onShare = vi.fn();
      const { result } = renderHook(() => useIngredientActions({ onShare }));

      await act(async () => {
        await result.current.handlers.handleShare(mockVideoIngredient);
      });

      expect(onShare).toHaveBeenCalledWith(mockVideoIngredient);
      expect(mockCopyToClipboard).not.toHaveBeenCalled();
    });

    it('copies a library deep link to the clipboard', async () => {
      const { result } = renderHook(() => useIngredientActions());

      await act(async () => {
        await result.current.handlers.handleShare(mockVideoIngredient);
      });

      expect(mockCopyToClipboard).toHaveBeenCalledWith(
        expect.stringContaining('https://app.test/acme'),
        {
          errorMessage: 'Failed to copy link',
          successMessage: 'Link copied to clipboard',
        },
      );
      expect(mockNotificationsService.success).not.toHaveBeenCalled();
    });

    it('reports clipboard failures', async () => {
      mockCopyToClipboard.mockRejectedValue(new Error('denied'));
      const { result } = renderHook(() => useIngredientActions());

      await act(async () => {
        await result.current.handlers.handleShare(mockVideoIngredient);
      });

      expect(mockNotificationsService.error).toHaveBeenCalledWith(
        'Failed to copy link',
      );
    });
  });

  describe('handleCopyPrompt', () => {
    it('delegates to the onCopyPrompt callback', async () => {
      const onCopyPrompt = vi.fn();
      const { result } = renderHook(() =>
        useIngredientActions({ onCopyPrompt }),
      );

      await act(async () => {
        await result.current.handlers.handleCopyPrompt(mockVideoIngredient);
      });

      expect(onCopyPrompt).toHaveBeenCalledWith(mockVideoIngredient);
    });

    it('copies the prompt text to the clipboard', async () => {
      const ingredient = {
        ...mockVideoIngredient,
        promptText: 'A neon skyline',
      } as IIngredient;
      const notifyInfo = vi.fn();
      mockCopyToClipboard.mockResolvedValue(undefined);
      mockNotificationsService.success.mockClear();
      (
        NotificationsService.getInstance as ReturnType<typeof vi.fn>
      ).mockReturnValue({
        ...mockNotificationsService,
        info: notifyInfo,
      });
      const { result } = renderHook(() => useIngredientActions());

      await act(async () => {
        await result.current.handlers.handleCopyPrompt(ingredient);
      });

      expect(mockCopyToClipboard).toHaveBeenCalledWith('A neon skyline', {
        errorMessage: 'Failed to copy prompt',
        successMessage: 'Prompt copied to clipboard',
      });
      expect(mockNotificationsService.success).not.toHaveBeenCalled();
    });

    it('informs when there is no prompt to copy', async () => {
      const notifyInfo = vi.fn();
      (
        NotificationsService.getInstance as ReturnType<typeof vi.fn>
      ).mockReturnValue({
        ...mockNotificationsService,
        info: notifyInfo,
      });
      const { result } = renderHook(() => useIngredientActions());

      await act(async () => {
        await result.current.handlers.handleCopyPrompt(mockVideoIngredient);
      });

      expect(notifyInfo).toHaveBeenCalledWith('No prompt to copy');
      expect(mockCopyToClipboard).not.toHaveBeenCalled();
    });
  });

  describe('handleReprompt and handleSeeDetails', () => {
    it('delegates reprompt to the callback', async () => {
      const onReprompt = vi.fn();
      const { result } = renderHook(() => useIngredientActions({ onReprompt }));

      await act(async () => {
        await result.current.handlers.handleReprompt(mockVideoIngredient);
      });

      expect(onReprompt).toHaveBeenCalledWith(mockVideoIngredient);
    });

    it('is a no-op when no reprompt callback is provided', async () => {
      const notifyInfo = vi.fn();
      (
        NotificationsService.getInstance as ReturnType<typeof vi.fn>
      ).mockReturnValue({
        ...mockNotificationsService,
        info: notifyInfo,
      });
      const { result } = renderHook(() => useIngredientActions());

      await act(async () => {
        await result.current.handlers.handleReprompt(mockVideoIngredient);
      });

      expect(notifyInfo).not.toHaveBeenCalled();
    });

    it('delegates see-details to the callback', async () => {
      const onSeeDetails = vi.fn();
      const { result } = renderHook(() =>
        useIngredientActions({ onSeeDetails }),
      );

      await act(async () => {
        await result.current.handlers.handleSeeDetails(mockVideoIngredient);
      });

      expect(onSeeDetails).toHaveBeenCalledWith(mockVideoIngredient);
    });
  });

  describe('update handlers', () => {
    it('updates sharing settings through the service', async () => {
      const { result } = renderHook(() => useIngredientActions());

      await act(async () => {
        await result.current.handlers.handleUpdateSharing(
          mockVideoIngredient,
          'isPublic',
          true,
        );
      });

      expect(mockIngredientsService.patch).toHaveBeenCalledWith(
        'ingredient-1',
        { isPublic: true },
      );
    });

    it('delegates sharing updates to the callback', async () => {
      const onUpdateSharing = vi.fn();
      const { result } = renderHook(() =>
        useIngredientActions({ onUpdateSharing }),
      );

      await act(async () => {
        await result.current.handlers.handleUpdateSharing(
          mockVideoIngredient,
          'isPublic',
          true,
        );
      });

      expect(onUpdateSharing).toHaveBeenCalledWith(
        mockVideoIngredient,
        'isPublic',
        true,
      );
      expect(mockIngredientsService.patch).not.toHaveBeenCalled();
    });

    it('merges and patches metadata', async () => {
      const patchMetadata = vi.fn().mockResolvedValue(undefined);
      mockGetIngredientsService.mockResolvedValue({
        ...mockIngredientsService,
        patchMetadata,
      });
      const { result } = renderHook(() => useIngredientActions());

      await act(async () => {
        await result.current.handlers.handleUpdateMetadata(
          mockVideoIngredient,
          'label',
          'Renamed',
        );
      });

      expect(patchMetadata).toHaveBeenCalledWith('ingredient-1', {
        label: 'Renamed',
      });
    });

    it('sends only the edited field and ignores fields that are not editable metadata', async () => {
      const patchMetadata = vi.fn().mockResolvedValue(undefined);
      mockGetIngredientsService.mockResolvedValue({
        ...mockIngredientsService,
        patchMetadata,
      });
      const { result } = renderHook(() => useIngredientActions());

      await act(async () => {
        await result.current.handlers.handleUpdateMetadata(
          mockVideoIngredient,
          'description',
          'Notes',
        );
        await result.current.handlers.handleUpdateMetadata(
          mockVideoIngredient,
          'width',
          '1280',
        );
      });

      expect(patchMetadata.mock.calls).toEqual([
        ['ingredient-1', { description: 'Notes' }],
      ]);
    });

    it('skips metadata updates for ingredients without metadata', async () => {
      const bareIngredient = {
        ...mockVideoIngredient,
        metadata: undefined,
      } as IIngredient;
      const { result } = renderHook(() => useIngredientActions());

      await act(async () => {
        await result.current.handlers.handleUpdateMetadata(
          bareIngredient,
          'label',
          'Renamed',
        );
      });

      expect(mockIngredientsService.patch).not.toHaveBeenCalled();
    });

    it('updates the parent relationship through the service', async () => {
      const { result } = renderHook(() => useIngredientActions());

      await act(async () => {
        await result.current.handlers.handleUpdateParent(
          mockVideoIngredient,
          'parent-1',
        );
      });

      expect(mockIngredientsService.patch).toHaveBeenCalledWith(
        'ingredient-1',
        { parent: 'parent-1' },
      );
    });

    it('clears the parent when null is provided', async () => {
      const { result } = renderHook(() => useIngredientActions());

      await act(async () => {
        await result.current.handlers.handleUpdateParent(
          mockVideoIngredient,
          null,
        );
      });

      expect(mockIngredientsService.patch).toHaveBeenCalledWith(
        'ingredient-1',
        { parent: undefined },
      );
    });
  });

  describe('asset status websocket flow', () => {
    it('subscribes after setting a logo and finishes on completion', async () => {
      const onRefresh = vi.fn();
      const unsubscribe = vi.fn();
      mockSubscribe.mockReturnValue(unsubscribe);
      const { result } = renderHook(() => useIngredientActions({ onRefresh }));

      await act(async () => {
        await result.current.handlers.handleSetAsLogo(mockImageIngredient);
      });

      expect(mockSubscribe).toHaveBeenCalledWith(
        'asset-status',
        expect.any(Function),
      );
      const handler = mockSubscribe.mock.calls.at(-1)?.[1] as (data: {
        assetId?: string;
        status?: string;
      }) => void;

      onRefresh.mockClear();
      act(() => {
        handler({ assetId: 'other-asset', status: 'completed' });
      });
      expect(onRefresh).not.toHaveBeenCalled();

      act(() => {
        handler({ assetId: 'asset-1', status: 'completed' });
      });
      expect(onRefresh).toHaveBeenCalled();
      expect(result.current.actionStates.isSettingAsLogo).toBe(false);
    });

    it('notifies when the pending banner asset fails', async () => {
      const unsubscribe = vi.fn();
      mockSubscribe.mockReturnValue(unsubscribe);
      const { result } = renderHook(() => useIngredientActions());

      await act(async () => {
        await result.current.handlers.handleSetAsBanner(mockImageIngredient);
      });

      const handler = mockSubscribe.mock.calls.at(-1)?.[1] as (data: {
        assetId?: string;
        status?: string;
      }) => void;

      act(() => {
        handler({ assetId: 'asset-1', status: 'failed' });
      });

      expect(mockNotificationsService.error).toHaveBeenCalledWith(
        'Failed to set as banner',
      );
    });

    it('handles set-as-logo request failures', async () => {
      mockAssetsService.postFromIngredient.mockRejectedValue(new Error('boom'));
      const { result } = renderHook(() => useIngredientActions());

      await act(async () => {
        await result.current.handlers.handleSetAsLogo(mockImageIngredient);
      });

      expect(mockNotificationsService.error).toHaveBeenCalledWith(
        'Failed to set as logo',
      );
      expect(result.current.actionStates.isSettingAsLogo).toBe(false);
    });

    it('requires an ingredient id for logo and banner', async () => {
      const bareIngredient = {
        ...mockImageIngredient,
        id: undefined,
      } as unknown as IIngredient;
      const { result } = renderHook(() => useIngredientActions());

      await act(async () => {
        await result.current.handlers.handleSetAsLogo(bareIngredient);
        await result.current.handlers.handleSetAsBanner(bareIngredient);
      });

      expect(mockNotificationsService.error).toHaveBeenCalledWith(
        'Ingredient ID is required',
      );
      expect(mockAssetsService.postFromIngredient).not.toHaveBeenCalled();
    });
  });

  describe('delete error paths', () => {
    it('reports failures from the onDeleteIngredient callback', async () => {
      const onDeleteIngredient = vi.fn().mockRejectedValue(new Error('boom'));
      const { result } = renderHook(() =>
        useIngredientActions({ onDeleteIngredient }),
      );

      await act(async () => {
        await result.current.handlers.handleDelete(mockVideoIngredient);
      });

      expect(mockNotificationsService.error).toHaveBeenCalledWith(
        'Failed to delete ingredient',
      );
      expect(result.current.actionStates.isDeleting).toBe(false);
    });

    it('reports failures from the default delete flow', async () => {
      mockIngredientsService.delete.mockRejectedValue(new Error('boom'));
      const { result } = renderHook(() => useIngredientActions());

      await act(async () => {
        await result.current.handlers.handleDelete(mockVideoIngredient);
      });

      expect(mockNotificationsService.error).toHaveBeenCalledWith(
        'Failed to delete ingredient',
      );
    });
  });
});
