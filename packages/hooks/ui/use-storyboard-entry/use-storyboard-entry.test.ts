import {
  AssetScope,
  IngredientCategory,
  IngredientStatus,
} from '@genfeedai/contracts';
import type { IIngredient } from '@genfeedai/contracts/interfaces';
import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useStoryboardEntry } from './use-storyboard-entry';

interface StoryboardRequest {
  clientRequestId: string;
  source: unknown;
}
interface FailureToast {
  message: string;
  options: {
    actionLabel?: string;
    description?: string;
    onAction?: () => void;
  };
}

const app = vi.hoisted(() => ({
  scope: {
    brandId: 'entry-brand',
    organizationId: 'entry-org',
    userId: 'entry-user',
    sessionId: 'entry-session',
  },
  /** The page the person is on. */
  path: '/library',
  toasts: [] as FailureToast[],
}));
/** The API: it stores one storyboard run per client request id. */
const api = vi.hoisted(() => ({
  library: [] as unknown[],
  requests: [] as Array<{ brandId: string; body: StoryboardRequest }>,
  respond: async (): Promise<void> => {},
  runs: new Map<string, string>(),
}));

vi.mock('@genfeedai/contexts/user/brand-context/brand-context', () => ({
  useBrand: () => app.scope,
}));
vi.mock('@hooks/auth/use-auth-identity/use-auth-identity', () => ({
  useAuthIdentity: () => app.scope,
}));
vi.mock('@hooks/auth/use-authed-service/use-authed-service', () => {
  const getService = async () => ({
    createStoryboardRun: async (brandId: string, body: StoryboardRequest) => {
      api.requests.push({ body, brandId });
      const id =
        api.runs.get(body.clientRequestId) ?? `run-${api.runs.size + 1}`;
      api.runs.set(body.clientRequestId, id);
      await api.respond();
      return { id };
    },
    findByIds: async (ids: string[]) =>
      (api.library as IIngredient[]).filter(({ id }) => ids.includes(id)),
  });
  return { useAuthedService: () => getService };
});
vi.mock('@hooks/navigation/use-org-url', () => {
  const href = (path: string) => `/entry-org/entry-brand${path}`;
  return { useOrgUrl: () => ({ href }) };
});
vi.mock('@services/content/ingredients.service', () => ({
  IngredientsService: {},
}));
vi.mock('@services/content/content-runs.service', () => ({
  ContentRunsService: {},
}));
vi.mock('@services/core/logger.service', () => ({
  logger: { error: () => undefined },
}));
vi.mock('@services/core/notifications.service', () => ({
  NotificationsService: {
    getInstance: () => ({
      error: (message: string, options: FailureToast['options']) => {
        app.toasts.push({ message, options });
      },
    }),
  },
}));
vi.mock('next/navigation', () => {
  const router = {
    push: (path: string) => {
      app.path = path;
    },
  };
  return { useRouter: () => router };
});
vi.mock('next-intl', () => {
  const translate = (key: string) => key;
  return { useTranslations: () => translate };
});

const storyboard = (run: string) => `/entry-org/entry-brand/storyboard/${run}`;

function asset(id: string, category = IngredientCategory.IMAGE): IIngredient {
  return {
    id,
    category,
    organizationId: 'entry-org',
    brandId: 'entry-brand',
    scope: AssetScope.USER,
    status: IngredientStatus.UPLOADED,
    isDeleted: false,
  } as IIngredient;
}
/** An API answer that waits until the test sends it. */
function heldAnswer() {
  let send: (error?: Error) => void = () => {};
  const answer = new Promise<void>((resolve, reject) => {
    send = (error) => (error ? reject(error) : resolve());
  });
  api.respond = () => answer;
  return (error?: Error) => act(async () => send(error));
}

describe('typed asset Storyboard entry', () => {
  beforeEach(() => {
    app.path = '/library';
    app.toasts = [];
    api.library = [];
    api.requests = [];
    api.respond = async () => {};
    api.runs.clear();
    Object.assign(app.scope, {
      brandId: 'entry-brand',
      organizationId: 'entry-org',
      userId: 'entry-user',
      sessionId: 'entry-session',
    });
  });

  it.each([
    [
      IngredientCategory.IMAGE,
      { kind: 'brief', brief: '', seedImageAssetId: 'owned' },
    ],
    [IngredientCategory.VIDEO, { kind: 'uploaded_video', assetId: 'owned' }],
  ])(
    'sends only the source and a request id, then opens the scoped run: %s',
    async (category, source) => {
      const { result } = renderHook(useStoryboardEntry);

      await act(async () =>
        result.current.createFromAsset(asset('owned', category)),
      );

      expect(api.requests).toEqual([
        {
          body: { clientRequestId: expect.any(String), source },
          brandId: 'entry-brand',
        },
      ]);
      expect(app.path).toBe(storyboard('run-1'));
    },
  );

  it('makes one storyboard from a finished upload, however often it is asked for', async () => {
    api.library = [asset('completed-upload', IngredientCategory.VIDEO)];
    const { result } = renderHook(useStoryboardEntry);

    await act(async () => {
      await Promise.all([
        result.current.createFromUploadAssetId('completed-upload'),
        result.current.createFromUploadAssetId('completed-upload'),
      ]);
    });

    expect(api.requests.map(({ body }) => body.source)).toEqual([
      { kind: 'uploaded_video', assetId: 'completed-upload' },
    ]);
    expect(app.path).toBe(storyboard('run-1'));
  });

  it('says when the finished upload is not an owned video, and can look again', async () => {
    api.library = [asset('uploaded-image')];
    const { result } = renderHook(useStoryboardEntry);

    await act(async () =>
      result.current.createFromUploadAssetId('uploaded-image'),
    );

    expect(app.toasts).toMatchObject([
      { message: 'creationFailed', options: { actionLabel: 'remixThisVideo' } },
    ]);
    expect(api.requests).toEqual([]);
    expect(app.path).toBe('/library');

    api.library = [asset('uploaded-image', IngredientCategory.VIDEO)];
    await act(async () => app.toasts[0].options.onAction?.());
    expect(app.path).toBe(storyboard('run-1'));
  });

  it('makes one storyboard from a double click and marks the asset as busy meanwhile', async () => {
    const sendAnswer = heldAnswer();
    const { result } = renderHook(useStoryboardEntry);
    const selected = asset('double-click');

    await act(async () => {
      void result.current.createFromAsset(selected);
      void result.current.createFromAsset(selected);
    });
    expect(result.current).toMatchObject({
      isCreating: true,
      pendingAssetId: 'double-click',
    });

    await sendAnswer();
    expect(api.runs.size).toBe(1);
    expect(app.path).toBe(storyboard('run-1'));
    expect(result.current).toMatchObject({
      isCreating: false,
      pendingAssetId: null,
    });
  });

  it('offers a retry after a lost answer, and the retry opens the run already made', async () => {
    api.respond = async () => {
      throw new TypeError('offline');
    };
    const { result } = renderHook(useStoryboardEntry);

    await act(async () => result.current.createFromAsset(asset('lost-answer')));
    expect(app.toasts).toMatchObject([
      {
        message: 'creationFailed',
        options: { actionLabel: 'Add to Storyboard' },
      },
    ]);
    expect(app.path).toBe('/library');

    api.respond = async () => {};
    await act(async () => app.toasts[0].options.onAction?.());

    expect(api.requests.map(({ body }) => body.source)).toEqual([
      { kind: 'brief', brief: '', seedImageAssetId: 'lost-answer' },
      { kind: 'brief', brief: '', seedImageAssetId: 'lost-answer' },
    ]);
    expect([...api.runs.values()]).toEqual(['run-1']);
    expect(app.path).toBe(storyboard('run-1'));
  });

  it.each([
    ['success', undefined],
    ['failure', new Error('late failure')],
  ])(
    'ignores a late %s after any part of the scope changed, even if it changed back',
    async (_outcome, error) => {
      for (const field of [
        'brandId',
        'organizationId',
        'userId',
        'sessionId',
      ] as const) {
        const sendAnswer = heldAnswer();
        const { rerender, result, unmount } = renderHook(useStoryboardEntry);
        await act(async () => {
          void result.current.createFromAsset(asset(`${_outcome}-${field}`));
        });
        expect(result.current.isCreating).toBe(true);

        const original = app.scope[field];
        app.scope[field] = 'other';
        rerender();
        app.scope[field] = original;
        rerender();
        await sendAnswer(error);

        expect({ field, path: app.path, toasts: app.toasts }).toEqual({
          field,
          path: '/library',
          toasts: [],
        });
        unmount();
      }
    },
  );

  it('ignores a late failure after the page closed', async () => {
    const sendAnswer = heldAnswer();
    const { result, unmount } = renderHook(useStoryboardEntry);
    await act(async () => {
      void result.current.createFromAsset(asset('unmount'));
    });

    unmount();
    await sendAnswer(new Error('late failure'));

    expect(app).toMatchObject({ path: '/library', toasts: [] });
  });

  it('shows why the API refused the video', async () => {
    api.respond = async () => {
      throw {
        errors: [
          {
            status: '422',
            detail: 'Choose a video up to 60 seconds and 100 MiB.',
          },
        ],
      };
    };
    const { result } = renderHook(useStoryboardEntry);

    await act(async () =>
      result.current.createFromAsset(
        asset('over-limit-video', IngredientCategory.VIDEO),
      ),
    );

    expect(app.toasts).toMatchObject([
      {
        message: 'creationFailed',
        options: {
          description: 'Choose a video up to 60 seconds and 100 MiB.',
        },
      },
    ]);
    expect(app.path).toBe('/library');
  });

  it('offers a storyboard from a colleague’s shared asset', () => {
    const { result } = renderHook(useStoryboardEntry);

    expect(
      result.current.canCreateFromAsset({
        ...asset('shared'),
        scope: AssetScope.BRAND,
      }),
    ).toBe(true);
  });

  it.each([
    ['of another brand', { brandId: 'foreign' }],
    ['of another organization', { organizationId: 'foreign' }],
    ['that was deleted', { isDeleted: true }],
    ['that is public', { scope: AssetScope.PUBLIC }],
    ['that is not finished', { status: IngredientStatus.PROCESSING }],
    ['that is not an image or video', { category: IngredientCategory.MUSIC }],
  ])('does not offer or accept an asset %s', async (_case, patch) => {
    const { result } = renderHook(useStoryboardEntry);
    const refused = { ...asset('invalid'), ...patch };

    expect(result.current.canCreateFromAsset(asset('invalid'))).toBe(true);
    expect(result.current.canCreateFromAsset(refused)).toBe(false);
    await act(async () => result.current.createFromAsset(refused));

    expect(api.requests).toEqual([]);
    expect(app.path).toBe('/library');
  });
});
