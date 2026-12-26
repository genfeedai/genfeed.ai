import {
  IngredientCategory,
  IngredientStatus,
  RouterPriority,
  VoiceProvider,
} from '@genfeedai/contracts';
import {
  LIBRARY_ASSETS_REFRESH_EVENT,
  MODEL_KEYS,
} from '@genfeedai/contracts/constants';
import type { IIngredient, IModel } from '@genfeedai/contracts/interfaces';
import { act, renderHook, waitFor } from '@testing-library/react';
import { AUTO_MODEL_OPTION_VALUE } from '@ui/dropdowns/model-selector/model-selector.constants';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return {
    useTranslations: (namespace: string) =>
      namespace === 'pages.studioPlayground.spend'
        ? translateFromCatalog(namespace)
        : (key: string) => key,
  };
});

const mockSubscribe = vi.fn();
const mockUnsubscribe = vi.fn();

vi.mock('@hooks/utils/use-socket-manager/use-socket-manager', () => ({
  useSocketManager: () => ({ subscribe: mockSubscribe }),
}));

const mockBeforeServiceLookup = vi.fn();

vi.mock('@hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: (factory: (token: string) => unknown) => async () => {
    await mockBeforeServiceLookup();
    return factory('stub-token');
  },
}));

const mockImagesPost = vi.fn();
const mockImagesEdit = vi.fn();
const mockImagesFindOne = vi.fn();
vi.mock('@services/ingredients/images.service', () => ({
  ImagesService: {
    getInstance: () => ({
      findOne: mockImagesFindOne,
      post: mockImagesPost,
      postEdit: mockImagesEdit,
    }),
  },
}));

const mockVideosPost = vi.fn();
const mockVideosFindOne = vi.fn();
vi.mock('@services/ingredients/videos.service', () => ({
  VideosService: {
    getInstance: () => ({ findOne: mockVideosFindOne, post: mockVideosPost }),
  },
}));

const mockMusicsPost = vi.fn();
const mockMusicsFindOne = vi.fn();
vi.mock('@services/ingredients/musics.service', () => ({
  MusicsService: {
    getInstance: () => ({ findOne: mockMusicsFindOne, post: mockMusicsPost }),
  },
}));

const mockVoicesGenerate = vi.fn();
vi.mock('@services/ingredients/voices.service', () => ({
  VoicesService: {
    getInstance: () => ({ generate: mockVoicesGenerate }),
  },
}));

const mockHeyGenGenerate = vi.fn();
vi.mock('@services/ingredients/heygen.service', () => ({
  HeyGenService: {
    getInstance: () => ({ generate: mockHeyGenGenerate }),
  },
}));

const mockIngredientsFindOne = vi.fn();
const mockCancelGeneration = vi.fn();
vi.mock('@services/content/ingredients.service', () => ({
  IngredientsService: {
    getInstance: () => ({
      findOne: mockIngredientsFindOne,
      cancelGeneration: mockCancelGeneration,
    }),
  },
}));

vi.mock('@services/core/logger.service', () => ({
  logger: { debug: vi.fn(), error: vi.fn(), info: vi.fn(), warn: vi.fn() },
}));

const mockNotificationsError = vi.fn();
const mockNotificationsWarning = vi.fn();
vi.mock('@services/core/notifications.service', () => ({
  NotificationsService: {
    getInstance: () => ({
      error: mockNotificationsError,
      warning: mockNotificationsWarning,
    }),
  },
}));

interface MediaHandler {
  onFailed: (message: string) => void;
  onSuccess: (result: unknown) => Promise<void> | void;
}

vi.mock('@services/core/socket-manager.service', () => ({
  createMediaHandler: (
    onSuccess: MediaHandler['onSuccess'],
    onFailed: MediaHandler['onFailed'],
  ) => ({ onFailed, onSuccess }),
}));

import { writeStudioPlaygroundSessionJobs } from '@/features/studio/playground/utils/studio-playground-session';
import {
  getDefaultStudioPlaygroundSettings,
  resolveModelKey,
} from '@/features/studio/playground/utils/studio-playground-settings';
import { useStudioGeneration } from './useStudioGeneration';

function makeModel(key: string, overrides: Partial<IModel> = {}): IModel {
  return { isActive: true, key, label: key, ...overrides } as IModel;
}

function renderStudioGeneration(
  overrides: Partial<Parameters<typeof useStudioGeneration>[0]> = {},
) {
  const type = overrides.type ?? 'image';

  return renderHook(() =>
    useStudioGeneration({
      brandId: 'brand-1',
      models: [makeModel('flux-dev')],
      settings: getDefaultStudioPlaygroundSettings(type),
      type,
      ...overrides,
    }),
  );
}

function captureHandler(): { current?: MediaHandler } {
  const captured: { current?: MediaHandler } = {};

  mockSubscribe.mockImplementation((_topic: string, handler: MediaHandler) => {
    captured.current = handler;
    return mockUnsubscribe;
  });

  return captured;
}

beforeEach(() => {
  vi.clearAllMocks();
  mockCancelGeneration.mockReset();
  mockBeforeServiceLookup.mockReset();
  window.sessionStorage.clear();
  mockSubscribe.mockReturnValue(mockUnsubscribe);
  mockImagesPost.mockResolvedValue({ pendingIngredientIds: ['img-1'] });
  mockVideosPost.mockResolvedValue({ pendingIngredientIds: ['vid-1'] });
  mockMusicsPost.mockResolvedValue({ pendingIngredientIds: ['mus-1'] });
  mockHeyGenGenerate.mockResolvedValue({
    data: { attributes: {}, id: 'avatar-clip-1', type: 'ingredients' },
  });
  mockVoicesGenerate.mockResolvedValue({
    id: 'voi-1',
    cdnUrl: 'https://a/v.mp3',
  });
  mockImagesFindOne.mockResolvedValue({
    id: 'img-1',
    status: IngredientStatus.PROCESSING,
  });
  mockVideosFindOne.mockResolvedValue({
    id: 'vid-1',
    status: IngredientStatus.PROCESSING,
  });
});

describe('resolveModelKey', () => {
  const settings = {
    ...getDefaultStudioPlaygroundSettings('image'),
    modelKey: 'flux-dev',
  };

  it('keeps the chosen model when the catalog still offers it', () => {
    expect(resolveModelKey(settings, [makeModel('flux-dev')], true)).toBe(
      'flux-dev',
    );
  });

  it('never carries a previous category model into the new catalog', () => {
    // Switching image → video leaves `modelKey` pointing at an image model.
    expect(resolveModelKey(settings, [makeModel('kling-v2')], true)).toBe(
      'kling-v2',
    );
    expect(resolveModelKey(settings, [], true)).toBe('');
  });

  it('lets the router decide for auto routing and catalog-less types', () => {
    expect(
      resolveModelKey(
        { ...settings, modelKey: AUTO_MODEL_OPTION_VALUE },
        [makeModel('flux-dev')],
        true,
      ),
    ).toBe('');
    expect(resolveModelKey(settings, [makeModel('flux-dev')], false)).toBe('');
  });
});

describe('useStudioGeneration request payloads', () => {
  it.each(['image', 'video'] as const)(
    'forwards the requested skills to %s without disabling harness or making them sticky',
    async (type) => {
      const { result } = renderStudioGeneration({ type });
      await act(async () => {
        await result.current.submit(
          'Reviewed result',
          {},
          { requestedSkillSlugs: ['cinema'] },
        );
      });
      const post = type === 'image' ? mockImagesPost : mockVideosPost;
      expect(post.mock.calls[0]?.[0]).toMatchObject({
        requestedSkillSlugs: ['cinema'],
      });
      expect(post.mock.calls[0]?.[0]).not.toHaveProperty('harness');
      await act(async () => {
        await result.current.submit('Other prompt');
      });
      expect(post.mock.calls[1]?.[0]).not.toHaveProperty('requestedSkillSlugs');
      expect(post.mock.calls[1]?.[0]).not.toHaveProperty('harness');
    },
  );

  it.each(['image', 'video'] as const)(
    'forwards a per-request override to %s without making it sticky',
    async (type) => {
      const { result } = renderStudioGeneration({ type });
      let isAccepted: boolean | undefined;
      await act(async () => {
        isAccepted = await result.current.submit(
          'Reviewed result',
          {},
          { harness: false },
        );
      });
      const post = type === 'image' ? mockImagesPost : mockVideosPost;
      // Accepted by the provider: the composer may clear its draft.
      expect(isAccepted).toBe(true);
      expect(post.mock.calls[0]?.[0]).toMatchObject({ harness: false });
      await act(async () => {
        await result.current.submit('Other prompt');
      });
      expect(post.mock.calls[1]?.[0]).not.toHaveProperty('harness');
    },
  );

  it.each(['image', 'video'] as const)(
    'forwards an explicit Knowledge pick to %s without making it sticky',
    async (type) => {
      const { result } = renderStudioGeneration({ type });
      await act(async () => {
        await result.current.submit(
          'Mascot poster',
          {},
          { knowledge: { sourceIds: ['source-1'] } },
        );
      });
      const post = type === 'image' ? mockImagesPost : mockVideosPost;
      expect(post.mock.calls[0]?.[0]).toMatchObject({
        knowledge: { sourceIds: ['source-1'] },
      });
      await act(async () => {
        await result.current.submit('Other prompt');
      });
      expect(post.mock.calls[1]?.[0]).not.toHaveProperty('knowledge');
    },
  );

  it('does not forward a media enhancement override to music generation', async () => {
    const { result } = renderStudioGeneration({ type: 'music' });
    await act(async () => {
      await result.current.submit('Music prompt', {}, { harness: false });
    });
    expect(mockMusicsPost).toHaveBeenCalled();
    expect(mockMusicsPost.mock.calls[0]?.[0]).not.toHaveProperty('harness');
  });

  it.each(['image', 'video'] as const)(
    'preserves blacklist entries and tag IDs when submitting %s',
    async (type) => {
      const blacklist = ['text, logos', 'watermark'];
      const tags = ['tag-1', 'tag-2'];
      const settings = {
        ...getDefaultStudioPlaygroundSettings(type),
        blacklist,
        tags,
      };
      const { result } = renderStudioGeneration({ settings, type });

      await act(async () => {
        await result.current.submit('A founder at a desk', {
          imageReferenceIds: ['reference-1'],
        });
      });

      const post = type === 'image' ? mockImagesPost : mockVideosPost;
      expect(post).toHaveBeenCalledWith(
        expect.objectContaining({
          blacklist,
          brand: 'brand-1',
          references: ['reference-1'],
          tags,
        }),
      );
    },
  );
});

describe('useStudioGeneration socket tracking', () => {
  it('subscribes on the ingredient collection topic for the type', async () => {
    const { result } = renderStudioGeneration();

    await act(async () => {
      await result.current.submit('A founder at a desk');
    });

    expect(mockSubscribe).toHaveBeenCalledWith(
      '/images/img-1',
      expect.anything(),
    );
    expect(result.current.jobs[0]?.status).toBe(IngredientStatus.PROCESSING);
  });

  it('keeps the requested aspect ratio while a generated asset is pending', async () => {
    const { result } = renderStudioGeneration({
      settings: {
        ...getDefaultStudioPlaygroundSettings('image'),
        aspectRatio: '4:5',
      },
    });

    await act(async () => {
      await result.current.submit('A founder at a desk');
    });

    expect(result.current.jobs[0]).toMatchObject({
      height: 1024,
      ingredientId: 'img-1',
      width: 816,
    });
  });

  it('resolves the finished asset and marks the card generated', async () => {
    const ingredient = {
      cdnUrl: 'https://a/i.png',
      id: 'img-1',
      status: IngredientStatus.GENERATED,
    };
    const captured = captureHandler();
    const { result } = renderStudioGeneration();

    await act(async () => {
      await result.current.submit('A founder at a desk');
    });

    mockImagesFindOne.mockResolvedValue(ingredient);
    await act(async () => {
      await captured.current?.onSuccess({ id: 'img-1' });
    });

    expect(mockImagesFindOne).toHaveBeenCalledWith('img-1');
    expect(result.current.jobs[0]?.status).toBe(IngredientStatus.GENERATED);
    expect(result.current.jobs[0]?.url).toBe('https://a/i.png');
    expect(result.current.jobs[0]?.ingredient).toBe(ingredient);
  });

  it('asks the wallet chip to re-read after a submit and after a finished result', async () => {
    const onRefresh = vi.fn();
    window.addEventListener('genfeed:topbar-balances:refresh', onRefresh);
    try {
      const captured = captureHandler();
      const { result } = renderStudioGeneration();

      await act(async () => {
        await result.current.submit('A founder at a desk');
      });
      const afterSubmit = onRefresh.mock.calls.length;
      expect(afterSubmit).toBeGreaterThan(0);

      mockImagesFindOne.mockResolvedValue({
        cdnUrl: 'https://a/i.png',
        id: 'img-1',
        status: IngredientStatus.GENERATED,
      });
      await act(async () => {
        await captured.current?.onSuccess({ id: 'img-1' });
      });
      expect(onRefresh.mock.calls.length).toBeGreaterThan(afterSubmit);
    } finally {
      window.removeEventListener('genfeed:topbar-balances:refresh', onRefresh);
    }
  });

  it('keeps result loading recoverable when the finished asset cannot be read', async () => {
    mockImagesFindOne.mockRejectedValue(new Error('403'));
    const captured = captureHandler();
    const { result } = renderStudioGeneration();

    await act(async () => {
      await result.current.submit('A founder at a desk');
    });

    await act(async () => {
      await captured.current?.onSuccess({ id: 'img-1' });
    });

    expect(result.current.jobs[0]?.status).toBe(IngredientStatus.PROCESSING);
    expect(result.current.jobs[0]?.error).toContain('could not be loaded');
  });

  it('fails the card and toasts when the socket reports an error', async () => {
    const refreshEvents: Event[] = [];
    const recordRefresh = (event: Event) => {
      refreshEvents.push(event);
    };
    window.addEventListener(LIBRARY_ASSETS_REFRESH_EVENT, recordRefresh);
    const captured = captureHandler();
    const { result } = renderStudioGeneration();

    await act(async () => {
      await result.current.submit('A founder at a desk');
    });

    await act(async () => {
      captured.current?.onFailed('GPU timeout');
    });

    expect(result.current.jobs[0]?.status).toBe(IngredientStatus.FAILED);
    expect(mockNotificationsError).toHaveBeenCalledWith('GPU timeout');
    expect(refreshEvents).toHaveLength(1);
    window.removeEventListener(LIBRARY_ASSETS_REFRESH_EVENT, recordRefresh);
  });

  it.each(['Cancelled by user', 'Processing timed out'])(
    'refreshes the wallet when a socket reports %s before its row can be hydrated',
    async (message) => {
      const refreshWallet = vi.fn();
      const captured = captureHandler();
      const { result } = renderStudioGeneration();
      await act(async () => {
        await result.current.submit('Portrait');
      });
      mockImagesFindOne.mockRejectedValue(new Error('Result unavailable'));
      window.addEventListener('genfeed:topbar-balances:refresh', refreshWallet);
      try {
        await act(async () => captured.current?.onFailed(message));
        expect(result.current.jobs[0]).toMatchObject({
          error: message,
          status: IngredientStatus.FAILED,
        });
        expect(refreshWallet).toHaveBeenCalledOnce();
      } finally {
        window.removeEventListener(
          'genfeed:topbar-balances:refresh',
          refreshWallet,
        );
      }
    },
  );

  it('drops every subscription on unmount', async () => {
    const { result, unmount } = renderStudioGeneration();

    await act(async () => {
      await result.current.submit('A founder at a desk');
    });

    unmount();

    expect(mockUnsubscribe).toHaveBeenCalled();
  });

  it('stamps one run id and recipe onto every output of a submit', async () => {
    mockImagesPost.mockResolvedValueOnce({
      pendingIngredientIds: ['img-1', 'img-2', 'img-3', 'img-4'],
    });
    const { result } = renderStudioGeneration({
      settings: {
        ...getDefaultStudioPlaygroundSettings('image'),
        mood: 'confident',
        outputs: 4,
        style: 'editorial',
      },
    });

    await act(async () => {
      await result.current.submit('A founder at a desk');
    });

    expect(result.current.jobs).toHaveLength(4);
    const runIds = new Set(result.current.jobs.map((job) => job.runId));
    expect(runIds.size).toBe(1);
    expect([...runIds][0]).toEqual(expect.any(String));
    expect(result.current.jobs[0]?.recipe).toMatchObject({
      mood: 'confident',
      outputs: 4,
      style: 'editorial',
      text: 'A founder at a desk',
      originalText: 'A founder at a desk',
    });
    expect(mockSubscribe).toHaveBeenCalledTimes(4);
  });

  it('resubscribes in-flight jobs after unmount so PROCESSING cards are not stranded', async () => {
    const { result, unmount } = renderStudioGeneration();

    await act(async () => {
      await result.current.submit('A founder at a desk');
    });

    expect(mockSubscribe).toHaveBeenCalledWith(
      '/images/img-1',
      expect.anything(),
    );

    unmount();
    mockSubscribe.mockClear();

    const remounted = renderStudioGeneration();

    await act(async () => {
      await Promise.resolve();
    });

    expect(mockSubscribe).toHaveBeenCalledWith(
      '/images/img-1',
      expect.anything(),
    );
    expect(remounted.result.current.jobs[0]).toMatchObject({
      id: 'img-1',
      status: IngredientStatus.PROCESSING,
    });
  });

  it('resubscribes pending gallery jobs passed back in after a remount', async () => {
    const { result } = renderStudioGeneration();

    await act(async () => {
      result.current.rehydratePending([
        {
          createdAt: 1,
          id: 'stored-processing',
          prompt: 'Still rendering',
          status: IngredientStatus.PROCESSING,
          type: 'video',
        },
      ]);
    });

    expect(mockSubscribe).toHaveBeenCalledWith(
      '/videos/stored-processing',
      expect.anything(),
    );
    expect(result.current.jobs[0]?.id).toBe('stored-processing');
  });

  it('removes a live job after its persisted asset is deleted', async () => {
    const { result } = renderStudioGeneration();

    await act(async () => {
      await result.current.submit('A founder at a desk');
    });
    act(() => result.current.removeJob('img-1'));

    expect(result.current.jobs).toEqual([]);
  });
});

describe('useStudioGeneration avatar submits', () => {
  const avatarVoiceRef = {
    externalVoiceId: 'voice-1',
    provider: VoiceProvider.ELEVENLABS,
    source: 'catalog',
  } as const;
  const avatarSettings = {
    ...getDefaultStudioPlaygroundSettings('avatar'),
    avatarPhotoUrl: 'https://cdn.genfeed.test/portrait.png',
    voiceId: 'voice-1',
    voiceRef: avatarVoiceRef,
  };

  it('posts the portrait url, never an ingredient id as a catalog avatar', async () => {
    const { result } = renderStudioGeneration({
      settings: avatarSettings,
      type: 'avatar',
    });

    await act(async () => {
      await result.current.submit('Hello from Genfeed');
    });

    expect(mockHeyGenGenerate).toHaveBeenCalledWith({
      aspectRatio: '9:16',
      autoSelectModel: true,
      photoUrl: 'https://cdn.genfeed.test/portrait.png',
      prioritize: avatarSettings.prioritize,
      text: 'Hello from Genfeed',
      voiceId: 'voice-1',
      voiceRef: avatarVoiceRef,
      voiceProvider: VoiceProvider.ELEVENLABS,
      avatarRef: undefined,
      useIdentity: true,
    });
    expect(mockHeyGenGenerate.mock.calls[0]?.[0]).not.toHaveProperty(
      'avatarId',
    );
  });

  it('sends the Advanced avatar engine instead of Auto', async () => {
    const { result } = renderStudioGeneration({
      models: [makeModel(MODEL_KEYS.HEYGEN_AVATAR_V)],
      settings: { ...avatarSettings, modelKey: MODEL_KEYS.HEYGEN_AVATAR_V },
      type: 'avatar',
    });

    await act(async () => {
      await result.current.submit('Hello from Genfeed');
    });

    expect(mockHeyGenGenerate).toHaveBeenCalledWith(
      expect.objectContaining({
        autoSelectModel: false,
        model: MODEL_KEYS.HEYGEN_AVATAR_V,
      }),
    );
    expect(mockHeyGenGenerate.mock.calls[0]?.[0]).not.toHaveProperty(
      'prioritize',
    );
  });

  it('reads the JSON:API envelope and waits on the videos topic', async () => {
    // `POST /videos/avatar` answers with a serialized ingredient and the clip
    // is published on `WebSocketPaths.video(id)`, not `/avatars/…`.
    const captured = captureHandler();
    const { result } = renderStudioGeneration({
      settings: avatarSettings,
      type: 'avatar',
    });

    await act(async () => {
      await result.current.submit('Hello from Genfeed');
    });

    expect(mockSubscribe).toHaveBeenCalledWith(
      '/videos/avatar-clip-1',
      expect.anything(),
    );

    await act(async () => {
      await captured.current?.onSuccess({ id: 'avatar-clip-1' });
    });

    expect(mockVideosFindOne).toHaveBeenCalledWith('avatar-clip-1');
    expect(mockIngredientsFindOne).not.toHaveBeenCalled();
  });

  it.each([
    ['avatar', { avatarPhotoUrl: undefined }],
    ['voice', { voiceId: undefined, voiceRef: undefined }],
    ['voice provider', { voiceRef: undefined }],
  ])('refuses an avatar video without a chosen %s', async (_label, patch) => {
    const { result } = renderStudioGeneration({
      settings: { ...avatarSettings, ...patch },
      type: 'avatar',
    });

    await act(async () => {
      await result.current.submit('Hello from Genfeed');
    });

    expect(mockHeyGenGenerate).not.toHaveBeenCalled();
    expect(mockNotificationsError).toHaveBeenCalledWith(
      'Pick an avatar and a voice before generating',
    );
  });
});

describe('useStudioGeneration overlapping submits', () => {
  it('accepts a second prompt while the first request is still being sent', async () => {
    let releaseFirst: (value: { pendingIngredientIds: string[] }) => void =
      () => {
        throw new Error('First request not started');
      };
    mockImagesPost
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            releaseFirst = resolve;
          }),
      )
      .mockResolvedValueOnce({ pendingIngredientIds: ['img-2'] });
    const { result } = renderStudioGeneration();
    let first = Promise.resolve(false);

    act(() => {
      first = result.current.submit('First prompt');
    });
    await waitFor(() => expect(mockImagesPost).toHaveBeenCalledTimes(1));

    let isSecondAccepted: boolean | undefined;
    await act(async () => {
      isSecondAccepted = await result.current.submit('Second prompt');
    });
    expect(isSecondAccepted).toBe(true);
    expect(mockImagesPost).toHaveBeenCalledTimes(2);

    await act(async () => {
      releaseFirst({ pendingIngredientIds: ['img-1'] });
      expect(await first).toBe(true);
    });
  });
});

describe('useStudioGeneration failures', () => {
  it('leaves a failed card behind when the submit itself throws', async () => {
    // A toast disappears; the operator still needs to reprompt without
    // retyping the prompt.
    mockImagesPost.mockRejectedValue(new Error('Insufficient credits'));
    const { result } = renderStudioGeneration();
    let isAccepted: boolean | undefined;

    await act(async () => {
      isAccepted = await result.current.submit('A founder at a desk');
    });

    // The composer keeps the prompt so the operator can retry it.
    expect(isAccepted).toBe(false);
    expect(result.current.jobs).toHaveLength(1);
    expect(result.current.jobs[0]).toMatchObject({
      error: 'Insufficient credits',
      height: 1024,
      prompt: 'A founder at a desk',
      status: IngredientStatus.FAILED,
      type: 'image',
      width: 1024,
    });
    expect(result.current.jobs[0]).not.toHaveProperty('ingredientId');
  });

  it('keeps a failed submission in the requested non-square ratio', async () => {
    mockImagesPost.mockRejectedValue(new Error('Provider unavailable'));
    const { result } = renderStudioGeneration({
      settings: {
        ...getDefaultStudioPlaygroundSettings('image'),
        aspectRatio: '4:5',
      },
    });

    await act(async () => {
      await result.current.submit('A founder at a desk');
    });

    expect(result.current.jobs[0]).toMatchObject({
      height: 1024,
      width: 816,
    });
  });

  it('refuses to submit without a brand', async () => {
    const { result } = renderStudioGeneration({ brandId: '' });

    await act(async () => {
      await result.current.submit('A founder at a desk');
    });

    expect(mockImagesPost).not.toHaveBeenCalled();
    expect(mockNotificationsError).toHaveBeenCalledWith(
      'Please set up a brand before generating',
    );
  });

  it('refuses to submit an empty prompt', async () => {
    const { result } = renderStudioGeneration();
    let isAccepted: boolean | undefined;

    await act(async () => {
      isAccepted = await result.current.submit('   ');
    });

    expect(isAccepted).toBe(false);
    expect(mockImagesPost).not.toHaveBeenCalled();
    expect(mockNotificationsError).toHaveBeenCalledWith('Prompt is required');
  });
});

describe('useStudioGeneration inline voice', () => {
  const elevenLabsRef = {
    externalVoiceId: 'voice-1',
    provider: VoiceProvider.ELEVENLABS,
    source: 'catalog',
  } as const;
  const heyGenRef = {
    externalVoiceId: 'clone-1',
    ownership: 'private',
    provider: VoiceProvider.HEYGEN,
    source: 'catalog',
  } as const;

  function voiceSettings(
    overrides: Partial<ReturnType<typeof getDefaultStudioPlaygroundSettings>>,
  ) {
    return {
      ...getDefaultStudioPlaygroundSettings('voice'),
      prioritize: RouterPriority.QUALITY,
      voiceId: 'voice-1',
      voiceRef: elevenLabsRef,
      ...overrides,
    };
  }

  it('lands a finished card with no socket phase', async () => {
    const { result } = renderStudioGeneration({
      settings: voiceSettings({ modelKey: AUTO_MODEL_OPTION_VALUE }),
      type: 'voice',
    });

    await act(async () => {
      await result.current.submit('Hello from Genfeed');
    });

    expect(mockSubscribe).not.toHaveBeenCalled();
    expect(result.current.jobs[0]).toMatchObject({
      id: 'voi-1',
      ingredientId: 'voi-1',
      ingredient: { id: 'voi-1', cdnUrl: 'https://a/v.mp3' },
      status: IngredientStatus.GENERATED,
      url: 'https://a/v.mp3',
    });
  });

  it('asks the server to route Auto for the voice provider', async () => {
    const { result } = renderStudioGeneration({
      settings: voiceSettings({
        modelKey: AUTO_MODEL_OPTION_VALUE,
        voiceId: 'clone-1',
        voiceRef: heyGenRef,
      }),
      type: 'voice',
    });

    await act(async () => {
      await result.current.submit('Hello from Genfeed');
    });

    expect(mockVoicesGenerate).toHaveBeenCalledExactlyOnceWith({
      autoSelectModel: true,
      prioritize: RouterPriority.QUALITY,
      speed: 1,
      text: 'Hello from Genfeed',
      voiceId: 'clone-1',
      voiceProvider: VoiceProvider.HEYGEN,
    });
  });

  it('sends the explicit speech model with the voice provider', async () => {
    const { result } = renderStudioGeneration({
      models: [
        makeModel(MODEL_KEYS.ELEVENLABS_V4),
        makeModel(MODEL_KEYS.HEYGEN_VOICE),
      ],
      settings: voiceSettings({
        modelKey: MODEL_KEYS.HEYGEN_VOICE,
        voiceId: 'clone-1',
        voiceRef: heyGenRef,
      }),
      type: 'voice',
    });

    await act(async () => {
      await result.current.submit('Hello from HeyGen');
    });

    expect(mockVoicesGenerate).toHaveBeenCalledExactlyOnceWith({
      model: MODEL_KEYS.HEYGEN_VOICE,
      speed: 1,
      text: 'Hello from HeyGen',
      voiceId: 'clone-1',
      voiceProvider: VoiceProvider.HEYGEN,
    });
  });

  it('refuses a voice from another provider than the selected speech model', async () => {
    const { result } = renderStudioGeneration({
      models: [
        makeModel(MODEL_KEYS.ELEVENLABS_V4),
        makeModel(MODEL_KEYS.HEYGEN_VOICE),
      ],
      settings: voiceSettings({
        modelKey: MODEL_KEYS.HEYGEN_VOICE,
        voiceRef: elevenLabsRef,
      }),
      type: 'voice',
    });

    await act(async () => {
      await result.current.submit('Mismatch');
    });

    expect(mockVoicesGenerate).not.toHaveBeenCalled();
    expect(mockNotificationsError).toHaveBeenCalledWith(
      'Pick a voice that matches the selected speech model',
    );
  });

  it.each([
    ['no voice', { voiceId: undefined, voiceRef: undefined }],
    ['a voice with no provider', { voiceRef: undefined }],
  ])('blocks generation with %s', async (_label, overrides) => {
    const { result } = renderStudioGeneration({
      settings: voiceSettings({
        modelKey: AUTO_MODEL_OPTION_VALUE,
        ...overrides,
      }),
      type: 'voice',
    });

    await act(async () => {
      await result.current.submit('Hello');
    });

    expect(mockVoicesGenerate).not.toHaveBeenCalled();
    expect(mockNotificationsError).toHaveBeenCalledWith(
      'Pick a voice before generating',
    );
  });
});

describe('Studio generation lifecycle recovery', () => {
  it.each([IngredientStatus.FAILED, IngredientStatus.GENERATED])(
    'refreshes Library for a polled %s result only when it failed without a socket event',
    async (status) => {
      const refreshLibrary = vi.fn();
      const onGenerated = vi.fn();
      const ingredient = {
        id: 'vid-1',
        brandId: 'brand-1',
        category: IngredientCategory.VIDEO,
        status,
      };
      mockVideosFindOne.mockResolvedValue(ingredient);
      window.addEventListener(LIBRARY_ASSETS_REFRESH_EVENT, refreshLibrary);
      const { result, unmount } = renderStudioGeneration({
        type: 'video',
        onGenerated,
      });

      try {
        act(() => {
          result.current.rehydratePending([
            {
              id: ingredient.id,
              ingredientId: ingredient.id,
              createdAt: 1,
              prompt: 'Saved video',
              status: IngredientStatus.PROCESSING,
              type: 'video',
            },
          ]);
        });

        await waitFor(() =>
          expect(result.current.jobs[0]).toMatchObject({ ingredient, status }),
        );
        expect(onGenerated).toHaveBeenCalledOnce();
        expect(refreshLibrary).toHaveBeenCalledTimes(
          status === IngredientStatus.FAILED ? 1 : 0,
        );
        expect(mockVideosPost).not.toHaveBeenCalled();

        act(() => window.dispatchEvent(new Event('focus')));
        expect(refreshLibrary).toHaveBeenCalledTimes(
          status === IngredientStatus.FAILED ? 1 : 0,
        );
      } finally {
        unmount();
        window.removeEventListener(
          LIBRARY_ASSETS_REFRESH_EVENT,
          refreshLibrary,
        );
      }
    },
  );

  it('shows submitting immediately while the request is still being sent', async () => {
    let finish:
      | ((value: { pendingIngredientIds: string[] }) => void)
      | undefined;
    mockImagesPost.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const { result } = renderStudioGeneration();
    let request: Promise<boolean> | undefined;
    await act(async () => {
      request = result.current.submit('Portrait');
      await Promise.resolve();
    });
    expect(result.current.jobs[0]).toMatchObject({
      phase: 'submitting',
      prompt: 'Portrait',
    });
    expect(mockImagesPost).toHaveBeenCalledOnce();
    await act(async () => {
      finish?.({ pendingIngredientIds: ['img-1'] });
      await request;
    });
    expect(result.current.jobs).toHaveLength(1);
    expect(result.current.jobs[0]?.id).toBe('img-1');
  });

  it('restores a completed result missed while the page was closed', async () => {
    const first = renderStudioGeneration();
    await act(async () => {
      await first.result.current.submit('Portrait');
    });
    first.unmount();
    mockImagesFindOne.mockResolvedValue({
      id: 'img-1',
      status: IngredientStatus.GENERATED,
      cdnUrl: 'https://a/finished.png',
    });
    const restored = renderStudioGeneration();
    await act(async () => {
      await Promise.resolve();
    });
    expect(restored.result.current.jobs[0]).toMatchObject({
      status: IngredientStatus.GENERATED,
      url: 'https://a/finished.png',
    });
  });

  it('uses the cancellation endpoint and preserves cancellation across refresh', async () => {
    mockCancelGeneration.mockResolvedValue({
      id: 'img-1',
      status: IngredientStatus.FAILED,
      generationError: 'Cancelled by user',
    });
    const first = renderStudioGeneration();
    await act(async () => {
      await first.result.current.submit('Portrait');
    });
    await act(async () => {
      await first.result.current.cancelJob(first.result.current.jobs[0]);
    });
    expect(mockCancelGeneration).toHaveBeenCalledWith('img-1');
    expect(first.result.current.jobs[0]).toMatchObject({
      phase: 'cancelled',
      status: IngredientStatus.FAILED,
    });
    expect(mockNotificationsError).not.toHaveBeenCalled();
    first.unmount();
    const restored = renderStudioGeneration();
    expect(restored.result.current.jobs[0]?.phase).toBe('cancelled');
  });

  it('tells the user when the provider has not confirmed the cancel', async () => {
    mockCancelGeneration.mockResolvedValue({
      id: 'img-1',
      status: IngredientStatus.PROCESSING,
    });
    const { result } = renderStudioGeneration();
    await act(async () => {
      await result.current.submit('Portrait');
    });
    await act(async () => {
      await result.current.cancelJob(result.current.jobs[0]);
    });
    expect(mockNotificationsWarning).toHaveBeenCalledWith(
      expect.stringContaining('has not confirmed the cancellation'),
    );
    expect(result.current.jobs[0]?.status).toBe(IngredientStatus.PROCESSING);
  });

  it('explains why a job without a server record cannot be cancelled', async () => {
    const { result } = renderStudioGeneration();
    await act(async () => {
      await result.current.submit('Portrait');
    });
    await act(async () => {
      await result.current.cancelJob({
        ...result.current.jobs[0],
        ingredientId: undefined,
      });
    });
    expect(mockCancelGeneration).not.toHaveBeenCalled();
    expect(mockNotificationsError).toHaveBeenCalledWith(
      expect.stringContaining('cannot be cancelled'),
    );
  });

  it('joins a second Cancel click to the request already in flight', async () => {
    let resolveCancel: (value: unknown) => void = () => undefined;
    mockCancelGeneration.mockReturnValue(
      new Promise((resolve) => {
        resolveCancel = resolve;
      }),
    );
    const { result } = renderStudioGeneration();
    await act(async () => {
      await result.current.submit('Portrait');
    });
    const job = result.current.jobs[0];
    let first: Promise<void> = Promise.resolve();
    let second: Promise<void> = Promise.resolve();
    await act(async () => {
      first = result.current.cancelJob(job);
      second = result.current.cancelJob(job);
      await Promise.resolve();
    });
    expect(mockCancelGeneration).toHaveBeenCalledTimes(1);
    await act(async () => {
      resolveCancel({
        id: 'img-1',
        status: IngredientStatus.FAILED,
        generationError: 'Cancelled by user',
      });
      await Promise.all([first, second]);
    });
    expect(result.current.jobs[0]?.phase).toBe('cancelled');
  });

  it('reports a cancel that never answers instead of hanging', async () => {
    vi.useFakeTimers();
    try {
      mockCancelGeneration.mockReturnValue(new Promise(() => undefined));
      const { result } = renderStudioGeneration();
      await act(async () => {
        await result.current.submit('Portrait');
      });
      let pending: Promise<void> = Promise.resolve();
      await act(async () => {
        pending = result.current.cancelJob(result.current.jobs[0]);
        await vi.advanceTimersByTimeAsync(30_000);
        await pending;
      });
      expect(mockNotificationsError).toHaveBeenCalledWith(
        expect.stringContaining('took too long'),
      );
      // The slot is free again: a retry sends a new request.
      mockCancelGeneration.mockResolvedValue({
        id: 'img-1',
        status: IngredientStatus.FAILED,
        generationError: 'Cancelled by user',
      });
      await act(async () => {
        await result.current.cancelJob(result.current.jobs[0]);
      });
      expect(mockCancelGeneration).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('does not relabel an already failed job as cancelled', async () => {
    mockCancelGeneration.mockResolvedValue({
      id: 'img-1',
      status: IngredientStatus.FAILED,
      generationError: 'Provider unavailable',
    });
    const { result } = renderStudioGeneration();
    await act(async () => {
      await result.current.submit('Portrait');
    });
    await act(async () => {
      await result.current.cancelJob(result.current.jobs[0]);
    });
    expect(result.current.jobs[0]?.phase).not.toBe('cancelled');
    expect(result.current.jobs[0]?.error).toBe('Provider unavailable');
  });

  it('ignores a late success after a cancellation event', async () => {
    const captured = captureHandler();
    const { result } = renderStudioGeneration();
    await act(async () => {
      await result.current.submit('Portrait');
    });
    act(() => captured.current?.onFailed('Cancelled by user'));
    await act(async () => {
      await captured.current?.onSuccess({ id: 'img-1' });
    });
    expect(result.current.jobs[0]).toMatchObject({
      phase: 'cancelled',
      status: IngredientStatus.FAILED,
    });
  });
});

describe('authoritative generation completion', () => {
  it('honors a persisted cancellation even when the socket says success', async () => {
    const captured = captureHandler();
    const { result } = renderStudioGeneration();
    await act(async () => {
      await result.current.submit('Portrait');
    });
    mockImagesFindOne.mockResolvedValue({
      id: 'img-1',
      status: IngredientStatus.FAILED,
      generationError: 'Cancelled by user',
    });
    await act(async () => {
      await captured.current?.onSuccess({ id: 'img-1' });
    });
    expect(result.current.jobs[0]).toMatchObject({
      status: IngredientStatus.FAILED,
      phase: 'cancelled',
    });
  });
});

describe('Crun quote-bound submission', () => {
  const model = 'crun/google/nano-banana-pro';
  const request = {
    model,
    text: 'A product',
    brandId: 'brand-1',
    outputs: 2 as const,
    references: ['ref-1'],
    crunControls: {
      contractVersion: 'reviewed-1',
      aspectRatio: '16:9',
      resolution: '2K' as const,
      outputFormat: 'png' as const,
    },
  };
  const quote = {
    isAvailable: true as const,
    modelKey: model,
    quoteId: 'quote-1',
    expiresAt: '2099-01-01T00:00:00.000Z',
    contractVersion: 'reviewed-1',
    credits: 12,
    billingMode: 'credits' as const,
    reasonCode: null,
  };
  function setup() {
    return renderStudioGeneration({
      models: [makeModel(model)],
      settings: {
        ...getDefaultStudioPlaygroundSettings('image'),
        modelKey: model,
        outputs: 2,
      },
    });
  }
  it('posts the canonical quote request once and retains accepted output tracking', async () => {
    const { result } = setup();
    await act(async () => {
      expect(
        await result.current.submit(
          request.text,
          {},
          { crunRequest: request, getCurrentCrunQuote: () => quote },
        ),
      ).toBe(true);
    });
    expect(mockImagesPost).toHaveBeenCalledExactlyOnceWith({
      ...request,
      crunQuoteId: quote.quoteId,
    });
    expect(mockImagesPost.mock.calls[0]?.[0]).not.toHaveProperty('width');
    expect(
      result.current.jobs.some((job) => job.ingredientId === 'img-1'),
    ).toBe(true);
  });
  it('does not send the same quote twice after an accepted request', async () => {
    const { result } = setup();
    await act(async () => {
      await result.current.submit(
        request.text,
        {},
        { crunRequest: request, getCurrentCrunQuote: () => quote },
      );
    });
    await act(async () => {
      expect(
        await result.current.submit(
          request.text,
          {},
          { crunRequest: request, getCurrentCrunQuote: () => quote },
        ),
      ).toBe(false);
    });
    expect(mockImagesPost).toHaveBeenCalledTimes(1);
  });
  it('blocks missing or expired quote admission before creating a job', async () => {
    const { result } = setup();
    await act(async () => {
      expect(
        await result.current.submit(
          request.text,
          {},
          { crunRequest: request, getCurrentCrunQuote: () => null },
        ),
      ).toBe(false);
    });
    expect(mockImagesPost).not.toHaveBeenCalled();
    expect(result.current.jobs).toHaveLength(0);
  });
  it('rejects quote invalidation during async service lookup', async () => {
    const { result } = setup();
    const current = vi.fn().mockReturnValueOnce(quote).mockReturnValue(null);
    await act(async () => {
      expect(
        await result.current.submit(
          request.text,
          {},
          { crunRequest: request, getCurrentCrunQuote: current },
        ),
      ).toBe(false);
    });
    expect(mockImagesPost).not.toHaveBeenCalled();
  });
  it('rejects a replacement quote after service lookup rather than consume a different intent', async () => {
    const { result } = setup();
    const current = vi
      .fn()
      .mockReturnValueOnce(quote)
      .mockReturnValue({ ...quote, quoteId: 'quote-2' });
    await act(async () => {
      expect(
        await result.current.submit(
          request.text,
          {},
          { crunRequest: request, getCurrentCrunQuote: current },
        ),
      ).toBe(false);
    });
    expect(mockImagesPost).not.toHaveBeenCalled();
  });
});

describe('canonical quote-bound Crun video submission', () => {
  const model = 'crun/kling/v2-5-turbo-pro' as const;
  const request = {
    model,
    text: 'Motion',
    brandId: 'brand-1',
    outputs: 4 as const,
    references: ['00000000-0000-4000-8000-000000000001'],
    endFrame: '00000000-0000-4000-8000-000000000002',
    crunControls: {
      contractVersion: 'video-v1',
      duration: 10 as const,
      guidanceScale: 0,
    },
  };
  const quote = {
    isAvailable: true as const,
    modelKey: model,
    contractVersion: 'video-v1',
    quoteId: 'video-quote',
    expiresAt: '2099-01-01T00:00:00.000Z',
    credits: 11,
    billingMode: 'credits' as const,
    reasonCode: null,
  };
  function setup() {
    return renderStudioGeneration({
      type: 'video',
      models: [makeModel(model)],
      settings: {
        ...getDefaultStudioPlaygroundSettings('video'),
        modelKey: model,
        outputs: 4,
      },
    });
  }
  it('posts one canonical body, tracks all accepted IDs and consumes no image endpoint', async () => {
    mockVideosPost.mockResolvedValue({
      id: 'video-1',
      pendingIngredientIds: ['video-1', 'video-2', 'video-3', 'video-4'],
    });
    const { result } = setup();
    await act(async () => {
      expect(
        await result.current.submit(
          request.text,
          { imageReferenceIds: ['start'], endFrameId: 'end' },
          { crunVideoRequest: request, getCurrentCrunQuote: () => quote },
        ),
      ).toBe(true);
    });
    expect(mockVideosPost).toHaveBeenCalledExactlyOnceWith({
      ...request,
      crunQuoteId: quote.quoteId,
    });
    expect(mockImagesPost).not.toHaveBeenCalled();
    expect(result.current.jobs[0]?.recipe).toMatchObject({
      modelKey: model,
      duration: 10,
      outputs: 4,
      references: request.references,
      endFrameId: request.endFrame,
      crunControls: {
        modelKey: model,
        contractVersion: 'video-v1',
        guidanceScale: 0,
      },
      isAudioEnabled: false,
    });
    expect(result.current.jobs[0]?.recipe?.crunControls).not.toHaveProperty(
      'duration',
    );
    expect(result.current.jobs[0]?.recipe).not.toHaveProperty('crunQuoteId');
    for (const id of ['video-1', 'video-2', 'video-3', 'video-4'])
      expect(mockSubscribe).toHaveBeenCalledWith(
        `/videos/${id}`,
        expect.anything(),
      );
    await act(async () => {
      expect(
        await result.current.submit(
          request.text,
          {},
          { crunVideoRequest: request, getCurrentCrunQuote: () => quote },
        ),
      ).toBe(false);
    });
    expect(mockVideosPost).toHaveBeenCalledTimes(1);
  });
  it('rejects a changed quote after authentication without a fallback', async () => {
    const current = vi.fn().mockReturnValueOnce(quote).mockReturnValue(null);
    const { result } = setup();
    await act(async () => {
      expect(
        await result.current.submit(
          request.text,
          {},
          { crunVideoRequest: request, getCurrentCrunQuote: current },
        ),
      ).toBe(false);
    });
    expect(mockVideosPost).not.toHaveBeenCalled();
    expect(mockImagesPost).not.toHaveBeenCalled();
  });
});

describe('dedicated image editing submission', () => {
  const modelKey = 'ideogram-ai/ideogram-4-5';
  it('routes Auto editing with the selected priority without discarding mask, seed or outputs', async () => {
    const captured = captureHandler();
    mockImagesEdit.mockResolvedValue({
      pendingIngredientIds: ['edited-auto-1', 'edited-auto-2'],
    });
    const { result } = renderStudioGeneration({
      type: 'image-edit',
      models: [
        {
          ...makeModel('black-forest-labs/flux-3-image-edit'),
          isDefault: true,
        },
        makeModel(modelKey),
      ],
      settings: {
        ...getDefaultStudioPlaygroundSettings('image-edit'),
        modelKey: AUTO_MODEL_OPTION_VALUE,
        prioritize: RouterPriority.COST,
        outputs: 2,
        editSeed: 0,
      },
    });
    await act(async () => {
      expect(
        await result.current.submit('Change the sign', {
          editSourceIds: ['source'],
          editMaskId: 'mask',
        }),
      ).toBe(true);
    });
    const payload = mockImagesEdit.mock.calls[0][1];
    expect(payload).toMatchObject({
      autoSelectModel: true,
      prioritize: RouterPriority.COST,
      outputs: 2,
      maskId: 'mask',
      seed: 0,
      size: 'source',
    });
    expect(payload).not.toHaveProperty('model');
    expect(payload).not.toHaveProperty('resolution');
    expect(result.current.jobs[0].recipe?.imageEdit).toBeUndefined();
    mockImagesFindOne.mockResolvedValue({
      id: 'edited-auto-2',
      category: IngredientCategory.IMAGE,
      status: IngredientStatus.GENERATED,
      imageEdit: { model: modelKey },
      metadata: { model: modelKey },
    });
    await act(async () => {
      await captured.current?.onSuccess({ id: 'edited-auto-2' });
    });
    expect(
      result.current.jobs.find((job) => job.id === 'edited-auto-2')?.modelKey,
    ).toBe(modelKey);
  });
  it('sends raw instructions, ordered sources, mask and seed to editing rather than generation', async () => {
    mockImagesEdit.mockResolvedValue({
      pendingIngredientIds: ['edited-1', 'edited-2'],
    });
    const { result } = renderStudioGeneration({
      type: 'image-edit',
      models: [makeModel(modelKey)],
      settings: {
        ...getDefaultStudioPlaygroundSettings('image-edit'),
        modelKey,
        outputs: 2,
        editSize: '1536x640',
        editSeed: 0,
        brandingMode: 'brand',
        style: 'cinematic',
      },
    });
    await act(async () => {
      expect(
        await result.current.submit('Change only the sign', {
          editSourceIds: ['source-1', 'source-2'],
          editMaskId: 'mask-1',
        }),
      ).toBe(true);
    });
    expect(mockImagesEdit).toHaveBeenCalledWith(
      'source-1',
      expect.objectContaining({
        prompt: 'Change only the sign',
        references: ['source-2'],
        maskId: 'mask-1',
        size: 'source',
        outputs: 2,
        seed: 0,
        model: modelKey,
        brand: 'brand-1',
      }),
    );
    expect(mockImagesPost).not.toHaveBeenCalled();
    const payload = mockImagesEdit.mock.calls[0][1];
    expect(payload).not.toHaveProperty('style');
    expect(payload).not.toHaveProperty('harness');
    expect(result.current.jobs).toHaveLength(2);
    expect(result.current.jobs[0].recipe?.imageEdit?.sourceIds).toEqual([
      'source-1',
      'source-2',
    ]);
  });
  it('blocks a missing source or unavailable explicit editing model without substituting a generation model', async () => {
    const { result } = renderStudioGeneration({
      type: 'image-edit',
      models: [makeModel(modelKey)],
      settings: {
        ...getDefaultStudioPlaygroundSettings('image-edit'),
        modelKey: 'flux-dev',
      },
    });
    await act(async () => {
      expect(
        await result.current.submit('Change the sign', {
          editSourceIds: ['source'],
        }),
      ).toBe(false);
    });
    expect(mockImagesEdit).not.toHaveBeenCalled();
    expect(mockImagesPost).not.toHaveBeenCalled();
  });
});

describe('MAI-Image edit submission', () => {
  it('posts one output with up to five ordered sources and none of the mask, seed, size or native controls', async () => {
    const modelKey = MODEL_KEYS.FAL_MAI_IMAGE_2_7_EDIT;
    mockImagesEdit.mockResolvedValue({ pendingIngredientIds: ['mai-edit'] });
    const { result } = renderStudioGeneration({
      type: 'image-edit',
      models: [makeModel(modelKey)],
      settings: {
        ...getDefaultStudioPlaygroundSettings('image-edit'),
        editSeed: 7,
        editSize: '1024x1024',
        modelKey,
        outputs: 3,
      },
    });
    const sources = Array.from({ length: 5 }, (_, i) => `source-${i}`);
    await act(async () => {
      expect(
        await result.current.submit('Change only the sign', {
          editMaskId: 'mask-1',
          editSourceIds: sources,
        }),
      ).toBe(true);
    });
    const [primary, payload] = mockImagesEdit.mock.calls[0];
    expect(primary).toBe('source-0');
    expect(payload).toMatchObject({
      model: modelKey,
      outputs: 1,
      references: sources.slice(1),
    });
    for (const field of [
      'aspectRatio',
      'maskId',
      'quality',
      'resolution',
      'seed',
      'size',
    ])
      expect(payload).not.toHaveProperty(field);
    expect(result.current.jobs[0].recipe?.imageEdit).toEqual({
      contractVersion: 'mai-image-edit-2026-11-24',
      model: modelKey,
      operation: 'image-edit',
      outputs: 1,
      sourceIds: sources,
    });
  });
  it('refuses six sources before posting', async () => {
    const modelKey = MODEL_KEYS.FAL_MAI_IMAGE_2_7_EDIT;
    const { result } = renderStudioGeneration({
      type: 'image-edit',
      models: [makeModel(modelKey)],
      settings: {
        ...getDefaultStudioPlaygroundSettings('image-edit'),
        modelKey,
      },
    });
    await act(async () => {
      expect(
        await result.current.submit('Change only the sign', {
          editSourceIds: ['1', '2', '3', '4', '5', '6'],
        }),
      ).toBe(false);
    });
    expect(mockImagesEdit).not.toHaveBeenCalled();
  });
});

describe('FLUX.3 submission and reusable native recipe', () => {
  it('posts native resolution/aspect ratio with ten ordered sources and no unsupported controls', async () => {
    const modelKey = 'black-forest-labs/flux-3-image-edit';
    mockImagesEdit.mockResolvedValue({ pendingIngredientIds: ['flux-edit'] });
    const { result } = renderStudioGeneration({
      type: 'image-edit',
      models: [makeModel(modelKey)],
      settings: {
        ...getDefaultStudioPlaygroundSettings('image-edit'),
        modelKey,
        resolution: '2k',
        aspectRatio: 'auto',
      },
    });
    const sources = Array.from({ length: 10 }, (_, i) => `source-${i}`);
    await act(async () => {
      expect(
        await result.current.submit('Change only the sign', {
          editSourceIds: sources,
        }),
      ).toBe(true);
    });
    const [primary, payload] = mockImagesEdit.mock.calls[0];
    expect(primary).toBe('source-0');
    expect(payload).toMatchObject({
      model: modelKey,
      resolution: '2k',
      aspectRatio: 'auto',
      outputs: 1,
      references: sources.slice(1),
    });
    for (const field of ['size', 'quality', 'maskId', 'seed'])
      expect(payload).not.toHaveProperty(field);
    expect(result.current.jobs[0].recipe?.imageEdit).toMatchObject({
      sourceIds: sources,
      resolution: '2k',
      aspectRatio: 'auto',
      grounding: false,
      outputs: 1,
    });
  });
  it('passes native resolution and aspect ratio on ordinary generation', async () => {
    const modelKey = 'black-forest-labs/flux-3-image';
    mockImagesPost.mockResolvedValue({ pendingIngredientIds: ['flux-gen'] });
    const { result } = renderStudioGeneration({
      type: 'image',
      models: [makeModel(modelKey)],
      settings: {
        ...getDefaultStudioPlaygroundSettings('image'),
        modelKey,
        resolution: '4k',
        aspectRatio: '21:9',
      },
    });
    await act(async () => {
      expect(await result.current.submit('A landscape', {})).toBe(true);
    });
    expect(mockImagesPost).toHaveBeenCalledWith(
      expect.objectContaining({
        model: modelKey,
        resolution: '4k',
        aspectRatio: '21:9',
        outputs: 1,
      }),
    );
  });
});

describe('pinned Auto submission', () => {
  const pinned = 'black-forest-labs/flux-3-image';

  it('sends the displayed Klein price with the actual image request', async () => {
    const key = MODEL_KEYS.REPLICATE_BLACK_FOREST_LABS_FLUX_2_KLEIN_4B;
    mockImagesPost.mockResolvedValue({ pendingIngredientIds: ['klein'] });
    const { result } = renderStudioGeneration({
      type: 'image',
      models: [makeModel(key)],
      settings: {
        ...getDefaultStudioPlaygroundSettings('image'),
        modelKey: key,
      },
    });
    await act(async () => {
      expect(
        await result.current.submit(
          'A phone photo',
          { imageReferenceIds: ['photo'] },
          { maximumImageCredits: 4 },
        ),
      ).toBe(true);
    });
    expect(mockImagesPost.mock.calls[0]?.[0]).toMatchObject({
      model: key,
      maximumImageCredits: 4,
      references: ['photo'],
    });
  });
  it('submits the model Auto was priced at instead of routing again', async () => {
    mockImagesPost.mockResolvedValue({ pendingIngredientIds: ['pinned'] });
    const { result } = renderStudioGeneration({
      type: 'image',
      models: [makeModel(pinned)],
      settings: {
        ...getDefaultStudioPlaygroundSettings('image'),
        aspectRatio: '7:5',
        modelKey: AUTO_MODEL_OPTION_VALUE,
        outputs: 3,
        resolution: '2K',
      },
    });
    await act(async () => {
      expect(
        await result.current.submit(
          'A landscape',
          {},
          { pinnedModelKey: pinned },
        ),
      ).toBe(true);
    });
    const body = mockImagesPost.mock.calls[0]?.[0];
    expect(body).toMatchObject({
      aspectRatio: '7:5',
      model: pinned,
      outputs: 1,
      resolution: '1k',
    });
    expect(body).toMatchObject({ autoSelectModel: false });
  });

  it.each(['image', 'video', 'image-edit', 'music'] as const)(
    'refuses %s when the confirmed model is no longer in the catalog',
    async (type) => {
      const settings = {
        ...getDefaultStudioPlaygroundSettings(type),
        modelKey: AUTO_MODEL_OPTION_VALUE,
      };
      const { result } = renderStudioGeneration({
        type,
        models: [makeModel('google/imagen-4')],
        settings,
      });
      await act(async () => {
        expect(
          await result.current.submit(
            'A landscape',
            { editSourceIds: ['source-1'] },
            { pinnedModelKey: pinned },
          ),
        ).toBe(false);
      });
      expect(mockImagesPost).not.toHaveBeenCalled();
      expect(mockImagesEdit).not.toHaveBeenCalled();
      expect(mockVideosPost).not.toHaveBeenCalled();
      expect(mockMusicsPost).not.toHaveBeenCalled();
      expect(result.current.jobs).toHaveLength(0);
      expect(settings.modelKey).toBe(AUTO_MODEL_OPTION_VALUE);
      expect(mockNotificationsError).toHaveBeenCalledExactlyOnceWith(
        'The confirmed model is no longer available. Get a fresh quote and confirm before generating again.',
      );
    },
  );

  it('checks the current catalog when a held confirmation submits, then awaits a fresh confirmed choice', async () => {
    const replacement = 'google/imagen-4';
    const settings = {
      ...getDefaultStudioPlaygroundSettings('image'),
      modelKey: AUTO_MODEL_OPTION_VALUE,
    };
    const { result, rerender } = renderHook(
      ({ models }) =>
        useStudioGeneration({
          brandId: 'brand-1',
          models,
          settings,
          type: 'image',
        }),
      { initialProps: { models: [makeModel(pinned)] } },
    );
    const confirmedSubmit = result.current.submit;
    rerender({ models: [makeModel(replacement)] });

    await act(async () => {
      expect(
        await confirmedSubmit('A landscape', {}, { pinnedModelKey: pinned }),
      ).toBe(false);
    });
    expect(mockImagesPost).not.toHaveBeenCalled();
    expect(result.current.jobs).toHaveLength(0);
    expect(mockNotificationsError).toHaveBeenCalledTimes(1);

    // A catalog refresh alone cannot retry the refused request.
    rerender({ models: [makeModel(replacement), makeModel(pinned)] });
    expect(mockImagesPost).not.toHaveBeenCalled();
    await act(async () => {
      expect(
        await confirmedSubmit(
          'A landscape',
          {},
          { pinnedModelKey: replacement },
        ),
      ).toBe(true);
    });
    expect(mockImagesPost).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ model: replacement, autoSelectModel: false }),
    );
    expect(settings.modelKey).toBe(AUTO_MODEL_OPTION_VALUE);
  });

  it.each(['image', 'video', 'image-edit', 'music'] as const)(
    'refuses %s if the confirmed model disappears during service lookup',
    async (type) => {
      const confirmedModel =
        type === 'image-edit'
          ? MODEL_KEYS.REPLICATE_BLACK_FOREST_LABS_FLUX_3_IMAGE_EDIT
          : pinned;
      const settings = {
        ...getDefaultStudioPlaygroundSettings(type),
        modelKey: AUTO_MODEL_OPTION_VALUE,
      };
      const { result, rerender } = renderHook(
        ({ models }) =>
          useStudioGeneration({ brandId: 'brand-1', models, settings, type }),
        { initialProps: { models: [makeModel(confirmedModel)] } },
      );
      let releaseLookup = () => {};
      mockBeforeServiceLookup.mockImplementationOnce(
        () =>
          new Promise<void>((resolve) => {
            releaseLookup = resolve;
          }),
      );
      let submitted: Promise<boolean> | undefined;
      act(() => {
        submitted = result.current.submit(
          'A landscape',
          { editSourceIds: ['source-1'] },
          { pinnedModelKey: confirmedModel },
        );
      });
      rerender({ models: [] });
      await act(async () => {
        releaseLookup();
        expect(await submitted).toBe(false);
      });
      expect(mockImagesPost).not.toHaveBeenCalled();
      expect(mockImagesEdit).not.toHaveBeenCalled();
      expect(mockVideosPost).not.toHaveBeenCalled();
      expect(mockMusicsPost).not.toHaveBeenCalled();
      expect(result.current.jobs).toHaveLength(0);
      expect(mockNotificationsError).toHaveBeenCalledExactlyOnceWith(
        'The confirmed model is no longer available. Get a fresh quote and confirm before generating again.',
      );
    },
  );

  it('does not pin the next submit', async () => {
    mockImagesPost.mockResolvedValue({ pendingIngredientIds: ['again'] });
    const { result } = renderStudioGeneration({
      type: 'image',
      models: [makeModel(pinned)],
      settings: {
        ...getDefaultStudioPlaygroundSettings('image'),
        modelKey: AUTO_MODEL_OPTION_VALUE,
      },
    });
    await act(async () => {
      await result.current.submit(
        'A landscape',
        {},
        { pinnedModelKey: pinned },
      );
    });
    await act(async () => {
      await result.current.submit('Another landscape');
    });
    expect(mockImagesPost.mock.calls[1]?.[0]).toMatchObject({
      autoSelectModel: true,
    });
  });
});

describe('video draft submission', () => {
  const full = 'google/veo-3.1';
  const fast = 'google/veo-3.1-fast';
  /** Veo 3.1 as the catalog seeds it: Lite first, then fast. */
  const fullModel = {
    durations: [4, 6, 8],
    draftModelKeys: ['google/veo-3.1-lite', fast],
  };
  const videoSettings = {
    ...getDefaultStudioPlaygroundSettings('video'),
    duration: 8,
    isAudioEnabled: true,
    modelKey: full,
    outputs: 2,
  };

  it('submits the cheap draft of the chosen model, not the real settings', async () => {
    mockVideosPost.mockResolvedValue({ pendingIngredientIds: ['draft'] });
    const { result } = renderStudioGeneration({
      type: 'video',
      models: [
        makeModel(full, fullModel),
        makeModel(fast, { durations: [4, 6, 8] }),
      ],
      settings: videoSettings,
    });
    await act(async () => {
      expect(
        await result.current.submit('A reveal', {}, { isDraft: true }),
      ).toBe(true);
    });
    expect(mockVideosPost.mock.calls[0]?.[0]).toMatchObject({
      duration: 4,
      isAudioEnabled: false,
      isDraft: true,
      model: fast,
    });
  });

  it('does not flag an ordinary submission as a draft', async () => {
    mockVideosPost.mockResolvedValue({ pendingIngredientIds: ['full'] });
    const { result } = renderStudioGeneration({
      type: 'video',
      models: [
        makeModel(full, fullModel),
        makeModel(fast, { durations: [4, 6, 8] }),
      ],
      settings: videoSettings,
    });
    await act(async () => {
      expect(await result.current.submit('A reveal', {}, {})).toBe(true);
    });
    expect(mockVideosPost.mock.calls[0]?.[0]).not.toHaveProperty('isDraft');
  });

  it('refuses a draft it cannot price rather than charging the full render', async () => {
    const { result } = renderStudioGeneration({
      type: 'video',
      models: [makeModel(full, fullModel)],
      settings: videoSettings,
    });
    await act(async () => {
      expect(
        await result.current.submit('A reveal', {}, { isDraft: true }),
      ).toBe(false);
    });
    expect(mockVideosPost).not.toHaveBeenCalled();
  });
});

describe('persisted video submission reconciliation', () => {
  it('hydrates a server-owned FAILED row once and refreshes both surfaces without synthetic duplication', async () => {
    const onGenerated = vi.fn();
    const refreshEvent = vi.fn();
    window.addEventListener(LIBRARY_ASSETS_REFRESH_EVENT, refreshEvent);
    const ingredient = {
      id: 'saved-video',
      brandId: 'brand-1',
      category: IngredientCategory.VIDEO,
      status: IngredientStatus.FAILED,
    } as IIngredient;
    mockVideosPost.mockRejectedValue({
      errors: [
        {
          detail: 'Submission failed',
          meta: { persistedVideoIngredientIds: ['saved-video'] },
        },
      ],
    });
    mockVideosFindOne.mockResolvedValue(ingredient);
    const { result } = renderStudioGeneration({ type: 'video', onGenerated });
    await act(async () => {
      expect(await result.current.submit('Saved prompt')).toBe(false);
    });
    expect(mockVideosFindOne).toHaveBeenCalledWith('saved-video', {
      brandId: 'brand-1',
    });
    expect(result.current.jobs).toHaveLength(1);
    expect(result.current.jobs[0]).toMatchObject({
      id: ingredient.id,
      ingredientId: ingredient.id,
      ingredient,
      recipe: { text: 'Saved prompt' },
      status: IngredientStatus.FAILED,
    });
    expect(onGenerated).toHaveBeenCalledTimes(1);
    expect(refreshEvent).toHaveBeenCalledTimes(1);
    expect(mockVideosPost).toHaveBeenCalledTimes(1);
    window.removeEventListener(LIBRARY_ASSETS_REFRESH_EVENT, refreshEvent);
  });
});

function persistedVideoFailure(ids: unknown) {
  return {
    errors: [
      {
        detail: 'Failed submission',
        meta: { persistedVideoIngredientIds: ids },
      },
    ],
  };
}
function persistedVideo(
  id: string,
  status = IngredientStatus.FAILED,
): IIngredient {
  return {
    id,
    brandId: 'brand-1',
    category: IngredientCategory.VIDEO,
    status,
  } as IIngredient;
}
function deferredVideo() {
  let resolve: (value: IIngredient | null) => void = () => {
    throw new Error('Deferred read not initialized');
  };
  const promise = new Promise<IIngredient | null>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
describe('collect-first persisted video hydration', () => {
  it('publishes nothing until sequential initial reads finish and never polls refused IDs', async () => {
    const first = deferredVideo();
    const second = deferredVideo();
    mockVideosPost.mockRejectedValue(
      persistedVideoFailure(['ready', 'refused']),
    );
    mockVideosFindOne.mockImplementation((id: string) =>
      id === 'ready' ? first.promise : second.promise,
    );
    const { result } = renderStudioGeneration({ type: 'video' });
    let submission = Promise.resolve(false);
    act(() => {
      submission = result.current.submit('Saved prompt');
    });
    await waitFor(() => expect(mockVideosFindOne).toHaveBeenCalledTimes(1));
    expect(
      result.current.jobs.every(
        (job) => job.phase === 'submitting' && !job.ingredientId,
      ),
    ).toBe(true);
    expect(mockSubscribe).not.toHaveBeenCalled();
    await act(async () => {
      first.resolve(persistedVideo('ready'));
    });
    expect(mockVideosFindOne).toHaveBeenCalledTimes(2);
    expect(
      result.current.jobs.every(
        (job) => job.phase === 'submitting' && !job.ingredientId,
      ),
    ).toBe(true);
    expect(mockSubscribe).not.toHaveBeenCalled();
    await act(async () => {
      second.resolve(null);
      await submission;
    });
    expect(result.current.jobs.map((job) => job.id)).toEqual(['ready']);
    expect(mockVideosFindOne.mock.calls).toEqual([
      ['ready', { brandId: 'brand-1' }],
      ['refused', { brandId: 'brand-1' }],
    ]);
    expect(mockSubscribe).not.toHaveBeenCalled();
  });
  it('atomically keeps mixed terminal/pending/transient outcomes and discards refusal without POST replay', async () => {
    mockVideosPost.mockRejectedValue(
      persistedVideoFailure(['failed', 'pending', 'transient', 'forbidden']),
    );
    mockVideosFindOne.mockImplementation(
      async (id: string, scope?: { brandId: string }) => {
        if (!scope) return persistedVideo(id, IngredientStatus.PROCESSING);
        if (id === 'forbidden') throw { errors: [{ status: '403' }] };
        if (id === 'transient') throw new Error('Transport unavailable');
        return persistedVideo(
          id,
          id === 'pending'
            ? IngredientStatus.PROCESSING
            : IngredientStatus.FAILED,
        );
      },
    );
    const { result } = renderStudioGeneration({ type: 'video' });
    await act(async () => {
      await result.current.submit('Saved prompt');
    });
    expect(result.current.jobs).toHaveLength(3);
    const failed = result.current.jobs.find((job) => job.id === 'failed');
    const pending = result.current.jobs.find((job) => job.id === 'pending');
    const transient = result.current.jobs.find((job) => job.id === 'transient');
    expect(failed?.status).toBe(IngredientStatus.FAILED);
    expect(pending?.status).toBe(IngredientStatus.PROCESSING);
    expect(transient).toMatchObject({
      ingredientId: 'transient',
      status: IngredientStatus.PROCESSING,
      error: 'The result could not be loaded. Reconnecting…',
    });
    expect(transient?.ingredient).toBeUndefined();
    expect(new Set(result.current.jobs.map((job) => job.runId)).size).toBe(1);
    expect(
      mockVideosFindOne.mock.calls.filter((call) => call[1]?.brandId),
    ).toEqual(
      ['failed', 'pending', 'transient', 'forbidden'].map((id) => [
        id,
        { brandId: 'brand-1' },
      ]),
    );
    expect(
      mockVideosFindOne.mock.calls
        .filter((call) => !call[1]?.brandId)
        .every((call) => ['pending', 'transient'].includes(call[0])),
    ).toBe(true);
    expect(mockSubscribe.mock.calls.map((call) => call[0]).sort()).toEqual([
      '/videos/pending',
      '/videos/transient',
    ]);
    expect(mockVideosPost).toHaveBeenCalledTimes(1);
  });
  it.each([
    'missing',
    'forbidden',
    'brand',
    'id',
    'category',
    'deleted',
    'status',
  ])('refuses %s identity before publication or subscription', async (kind) => {
    mockVideosPost.mockRejectedValue(persistedVideoFailure(['saved']));
    const row = persistedVideo('saved');
    if (kind === 'missing') mockVideosFindOne.mockResolvedValue(null);
    else if (kind === 'forbidden')
      mockVideosFindOne.mockRejectedValue({ response: { status: 403 } });
    else
      mockVideosFindOne.mockResolvedValue({
        ...row,
        ...(kind === 'brand'
          ? { brandId: 'foreign' }
          : kind === 'id'
            ? { id: 'other' }
            : kind === 'category'
              ? { category: IngredientCategory.IMAGE }
              : kind === 'deleted'
                ? { isDeleted: true }
                : { status: 'INVALID' }),
      });
    const { result } = renderStudioGeneration({ type: 'video' });
    await act(async () => {
      await result.current.submit('Saved');
    });
    expect(result.current.jobs).toHaveLength(1);
    expect(result.current.jobs[0].id).toMatch(/^failed-/);
    expect(result.current.jobs[0].ingredientId).toBeUndefined();
    expect(mockSubscribe).not.toHaveBeenCalled();
    expect(mockVideosFindOne).toHaveBeenCalledTimes(1);
  });
  it.each([undefined, [], ['saved', 'saved'], ['bad ']])(
    'keeps malformed/pre-placeholder errors local and refreshes Library (%j)',
    async (ids) => {
      mockVideosPost.mockRejectedValue(persistedVideoFailure(ids));
      const refresh = vi.fn();
      const { result } = renderStudioGeneration({
        type: 'video',
        onGenerated: refresh,
      });
      await act(async () => {
        await result.current.submit('Saved');
      });
      expect(result.current.jobs[0].id).toMatch(/^failed-/);
      expect(mockVideosFindOne).not.toHaveBeenCalled();
      expect(refresh).toHaveBeenCalledOnce();
    },
  );
  it('stops remaining hydration and refresh after a brand switch during an awaited read', async () => {
    const read = deferredVideo();
    mockVideosPost.mockRejectedValue(
      persistedVideoFailure(['saved', 'second']),
    );
    mockVideosFindOne.mockReturnValue(read.promise);
    const onGenerated = vi.fn();
    const { result, rerender } = renderHook(
      ({ brandId }) =>
        useStudioGeneration({
          brandId,
          type: 'video',
          models: [],
          settings: getDefaultStudioPlaygroundSettings('video'),
          onGenerated,
        }),
      { initialProps: { brandId: 'brand-1' } },
    );
    let submission = Promise.resolve(false);
    act(() => {
      submission = result.current.submit('Saved');
    });
    await waitFor(() => expect(mockVideosFindOne).toHaveBeenCalledOnce());
    rerender({ brandId: 'brand-2' });
    await act(async () => {
      read.resolve(persistedVideo('saved'));
      await submission;
    });
    expect(result.current.jobs).toEqual([]);
    expect(mockVideosFindOne).toHaveBeenCalledOnce();
    expect(onGenerated).not.toHaveBeenCalled();
    expect(mockSubscribe).not.toHaveBeenCalled();
  });
});

describe('failed Studio card recovery hydration (#6398)', () => {
  function failedVideoRow(overrides: Partial<IIngredient> = {}): IIngredient {
    return {
      id: 'vid-1',
      brandId: 'brand-1',
      category: IngredientCategory.VIDEO,
      generationError: 'Service unavailable (503)',
      modelUsed: 'hailuo-02',
      promptText: 'Saved prompt',
      status: IngredientStatus.FAILED,
      ...overrides,
    } as IIngredient;
  }

  it('attaches the persisted FAILED row after a socket failure so the card can offer recovery', async () => {
    const captured = captureHandler();
    const row = failedVideoRow();
    const { result } = renderStudioGeneration({ type: 'video' });
    await act(async () => {
      await result.current.submit('Saved prompt');
    });
    // Status polling reads without a scope and still sees PROCESSING; only the
    // brand-scoped failed-row read returns the persisted FAILED ingredient.
    mockVideosFindOne.mockImplementation(
      async (_id: string, scope?: { brandId: string }) =>
        scope ? row : { id: 'vid-1', status: IngredientStatus.PROCESSING },
    );

    await act(async () => {
      captured.current?.onFailed('Hailuo generation failed');
    });

    await waitFor(() =>
      expect(result.current.jobs[0]).toMatchObject({
        id: 'vid-1',
        ingredientId: 'vid-1',
        ingredient: row,
        error: 'Hailuo generation failed',
        status: IngredientStatus.FAILED,
      }),
    );
    expect(mockVideosFindOne).toHaveBeenCalledWith(
      'vid-1',
      { brandId: 'brand-1' },
      expect.any(AbortSignal),
    );
    const reads = mockVideosFindOne.mock.calls.length;

    act(() => window.dispatchEvent(new Event('focus')));
    await act(async () => {
      await Promise.resolve();
    });
    expect(mockVideosFindOne).toHaveBeenCalledTimes(reads);
  });

  it('hydrates a session-restored failed card that lost its row on reload', async () => {
    writeStudioPlaygroundSessionJobs('brand-1', [
      {
        createdAt: 1,
        error: 'Hailuo generation failed',
        id: 'vid-1',
        ingredientId: 'vid-1',
        prompt: 'Saved prompt',
        status: IngredientStatus.FAILED,
        type: 'video',
      },
      {
        createdAt: 2,
        error: 'Rejected before a placeholder existed',
        id: 'failed-local',
        prompt: 'Local only',
        status: IngredientStatus.FAILED,
        type: 'video',
      },
    ]);
    const row = failedVideoRow();
    mockVideosFindOne.mockResolvedValue(row);

    const { result } = renderStudioGeneration({ type: 'video' });

    await waitFor(() =>
      expect(
        result.current.jobs.find((job) => job.id === 'vid-1')?.ingredient,
      ).toEqual(row),
    );
    expect(
      result.current.jobs.find((job) => job.id === 'failed-local')?.ingredient,
    ).toBeUndefined();
    expect(mockVideosFindOne).toHaveBeenCalledOnce();
    expect(mockVideosFindOne).toHaveBeenCalledWith(
      'vid-1',
      { brandId: 'brand-1' },
      expect.any(AbortSignal),
    );
  });

  it('repeats every read of a run abandoned by a job-list change', async () => {
    writeStudioPlaygroundSessionJobs('brand-1', [
      ...['vid-1', 'vid-2'].map((id, index) => ({
        createdAt: index + 1,
        id,
        ingredientId: id,
        prompt: 'Saved prompt',
        status: IngredientStatus.FAILED,
        type: 'video' as const,
      })),
      {
        createdAt: 3,
        id: 'failed-local',
        prompt: 'Local only',
        status: IngredientStatus.FAILED,
        type: 'video',
      },
    ]);
    const firstSecondRead = deferredVideo();
    let secondReads = 0;
    mockVideosFindOne.mockImplementation(async (id: string) => {
      if (id === 'vid-2' && secondReads++ === 0) return firstSecondRead.promise;
      return failedVideoRow({ id });
    });
    const { result } = renderStudioGeneration({ type: 'video' });
    await waitFor(() => expect(mockVideosFindOne).toHaveBeenCalledTimes(2));

    act(() => result.current.removeJob('failed-local'));
    await act(async () => {
      firstSecondRead.resolve(failedVideoRow({ id: 'vid-2' }));
    });

    await waitFor(() =>
      expect(
        result.current.jobs.map((job) => job.ingredient?.id ?? null),
      ).toEqual(['vid-1', 'vid-2']),
    );
  });

  it.each([
    ['foreign brand', { brandId: 'brand-2' }],
    ['deleted', { isDeleted: true }],
    ['no longer failed', { status: IngredientStatus.GENERATED }],
    ['different id', { id: 'vid-2' }],
  ])('keeps a %s row off the failed card', async (_label, overrides) => {
    writeStudioPlaygroundSessionJobs('brand-1', [
      {
        createdAt: 1,
        id: 'vid-1',
        ingredientId: 'vid-1',
        prompt: 'Saved prompt',
        status: IngredientStatus.FAILED,
        type: 'video',
      },
    ]);
    mockVideosFindOne.mockResolvedValue(failedVideoRow(overrides));

    const { result } = renderStudioGeneration({ type: 'video' });

    await waitFor(() => expect(mockVideosFindOne).toHaveBeenCalledOnce());
    await act(async () => {
      await Promise.resolve();
    });
    expect(result.current.jobs[0]).toMatchObject({
      id: 'vid-1',
      status: IngredientStatus.FAILED,
    });
    expect(result.current.jobs[0]?.ingredient).toBeUndefined();
  });
});

describe('audio reference submission', () => {
  const modelKey = MODEL_KEYS.REPLICATE_MINIMAX_H3;
  it('posts ordered image, clip and audio ingredient IDs in separate fields', async () => {
    const { result } = renderStudioGeneration({
      type: 'video',
      models: [makeModel(modelKey)],
      settings: { ...getDefaultStudioPlaygroundSettings('video'), modelKey },
    });
    await act(async () =>
      expect(
        await result.current.submit('Synthetic mixed media', {
          imageReferenceIds: ['still-b', 'still-a'],
          videoReferenceIds: ['clip'],
          audioReferenceIds: ['voice-b', 'recording-a'],
        }),
      ).toBe(true),
    );
    expect(mockVideosPost).toHaveBeenCalledWith(
      expect.objectContaining({
        references: ['still-b', 'still-a'],
        videoReferences: ['clip'],
        audioReferences: ['voice-b', 'recording-a'],
      }),
    );
  });
  it.each([
    {
      type: 'video' as const,
      key: MODEL_KEYS.REPLICATE_PRUNAAI_P_VIDEO,
      audio: ['voice'],
      visual: ['still'],
    },
    {
      type: 'video' as const,
      key: modelKey,
      audio: ['a', 'b', 'c', 'd'],
      visual: ['still'],
    },
    { type: 'video' as const, key: modelKey, audio: ['voice'], visual: [] },
    {
      type: 'image' as const,
      key: modelKey,
      audio: ['voice'],
      visual: ['still'],
    },
    {
      type: 'video' as const,
      key: AUTO_MODEL_OPTION_VALUE,
      audio: ['voice'],
      visual: ['still'],
    },
  ])(
    'blocks unsupported audio before any generation request: %j',
    async ({ type, key, audio, visual }) => {
      const { result } = renderStudioGeneration({
        type,
        models: [makeModel(key)],
        settings: {
          ...getDefaultStudioPlaygroundSettings(type),
          modelKey: key,
        },
      });
      await act(async () =>
        expect(
          await result.current.submit('Synthetic video', {
            audioReferenceIds: audio,
            imageReferenceIds: visual,
          }),
        ).toBe(false),
      );
      expect(mockVideosPost).not.toHaveBeenCalled();
      expect(mockImagesPost).not.toHaveBeenCalled();
    },
  );

  it('reconciles multiple pending jobs concurrently and ignores unrelated completed job updates', async () => {
    const startedIds: string[] = [];
    const resolvers = new Map<string, (value: unknown) => void>();
    mockImagesFindOne.mockImplementation(
      (id: string) =>
        new Promise((resolve) => {
          startedIds.push(id);
          resolvers.set(id, resolve);
        }),
    );

    const { result, unmount } = renderStudioGeneration({ type: 'image' });
    try {
      act(() => {
        result.current.rehydratePending([
          {
            createdAt: 1,
            id: 'img-a',
            ingredientId: 'img-a',
            prompt: 'A',
            status: IngredientStatus.PROCESSING,
            type: 'image',
          },
          {
            createdAt: 2,
            id: 'img-b',
            ingredientId: 'img-b',
            prompt: 'B',
            status: IngredientStatus.PROCESSING,
            type: 'image',
          },
        ]);
      });

      await waitFor(() =>
        expect(startedIds.slice().sort()).toEqual(['img-a', 'img-b']),
      );

      // Both fetches started concurrently before either resolved.
      await act(async () => {
        resolvers.get('img-a')?.({
          cdnUrl: 'https://cdn.test/a.png',
          id: 'img-a',
          status: IngredientStatus.GENERATED,
        });
        resolvers.get('img-b')?.({
          cdnUrl: 'https://cdn.test/b.png',
          id: 'img-b',
          status: IngredientStatus.GENERATED,
        });
        await Promise.resolve();
      });

      await waitFor(() => {
        expect(
          result.current.jobs.every(
            (job) => job.status === IngredientStatus.GENERATED,
          ),
        ).toBe(true);
      });
    } finally {
      unmount();
    }
  });
});
