import { IngredientCategory } from '@genfeedai/contracts';
import { MODEL_KEYS } from '@genfeedai/contracts/constants';
import type { IIngredient } from '@genfeedai/contracts/interfaces';
import type { MasonryActionStates } from '@genfeedai/contracts/interfaces/hooks/hooks.interface';
import type { ImagesService } from '@genfeedai/services/ingredients/images.service';
import type { VideosService } from '@genfeedai/services/ingredients/videos.service';
import {
  useEnhanceUpscale,
  type VideoUpscaleSelection,
} from '@hooks/ui/ingredient/use-enhance-upscale/use-enhance-upscale';
import { act, renderHook } from '@testing-library/react';
import { useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const TOPAZ_IMAGE = MODEL_KEYS.REPLICATE_TOPAZ_IMAGE_UPSCALE;
const TOPAZ_VIDEO = MODEL_KEYS.REPLICATE_TOPAZ_VIDEO_UPSCALE;
const BYTEDANCE_VIDEO = MODEL_KEYS.REPLICATE_BYTEDANCE_VIDEO_UPSCALER;

const topazImage = { cost: 10, key: TOPAZ_IMAGE, name: 'Topaz Image Upscale' };
const topazVideo = { cost: 20, key: TOPAZ_VIDEO, label: 'Topaz Video Upscale' };
const bytedanceVideo = {
  cost: 30,
  key: BYTEDANCE_VIDEO,
  label: 'ByteDance Video Upscaler',
};

interface Catalog {
  imageUpscaleModels: Array<{ cost?: number | null; key: string }>;
  videoUpscaleModels: Array<{ cost?: number | null; key: string }>;
}

const screen = vi.hoisted(() => ({
  catalog: {} as Catalog,
  /** The messages the person was shown, in order. */
  messages: [] as Array<[kind: string, text: string]>,
}));

vi.mock('@hooks/data/elements/use-elements/use-elements', () => ({
  useElements: () => screen.catalog,
}));
vi.mock('@genfeedai/services/core/notifications.service', () => {
  const show = (kind: string) => (text: string) => {
    screen.messages.push([kind, text]);
  };
  return {
    NotificationsService: {
      getInstance: () => ({
        error: show('error'),
        info: show('info'),
        success: show('success'),
      }),
    },
  };
});
vi.mock('@genfeedai/services/core/logger.service', () => ({
  logger: { debug: () => {}, error: () => {}, info: () => {} },
}));

interface UpscaleJob {
  id: string;
  options: unknown;
  route: 'images' | 'videos';
}

/** The API: it charges for every job it accepts and adds the result to the Library. */
const api = {
  jobs: [] as UpscaleJob[],
  library: [] as string[],
  /** Holds or fails the next answers. */
  respond: async (): Promise<void> => {},
  /** Holds the client before it can send anything. */
  signIn: async (): Promise<void> => {},
};

function connect(route: UpscaleJob['route']) {
  return async () => {
    await api.signIn();
    return {
      postUpscale: async (id: string, options: unknown) => {
        api.jobs.push({ id, options, route });
        await api.respond();
        api.library.push(`${id}-result`);
      },
    };
  };
}

const image = { category: IngredientCategory.IMAGE, id: 'image-1' };
const video = { category: IngredientCategory.VIDEO, id: 'video-1' };
const as = (ingredient: { category: IngredientCategory; id: string }) =>
  ingredient as IIngredient;

/** The Library page: what it lists, what it marks as busy, and the actions. */
function openLibrary(scopeKey = 'org:brand:actor:session-1') {
  return renderHook(
    (props) => {
      const [listed, setListed] = useState<string[]>([]);
      const [busy, setBusy] = useState({} as MasonryActionStates);
      const actions = useEnhanceUpscale({
        getImagesService: connect(
          'images',
        ) as unknown as () => Promise<ImagesService>,
        getVideosService: connect(
          'videos',
        ) as unknown as () => Promise<VideosService>,
        onRefresh: () => setListed([...api.library]),
        scopeKey: props.scopeKey,
        setActionStates: setBusy,
      });
      return { ...actions, busy, listed };
    },
    { initialProps: { scopeKey } },
  );
}

type Library = ReturnType<typeof openLibrary>['result'];

// A person does not wait for the answer, so neither do these.
const askForUpscale = (library: Library, ingredient = video) =>
  act(async () => {
    void library.current.handleUpscale(as(ingredient));
  });
const confirmUpscale = (library: Library, selection?: VideoUpscaleSelection) =>
  act(async () => {
    void library.current.executeUpscale(selection);
  });
const enhance = (library: Library, ingredient = image) =>
  act(async () => {
    void library.current.handleEnhance(as(ingredient));
  });

/** A step that waits until the test lets it go on. */
function gate() {
  let open: () => void = () => {};
  const passed = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { open: () => act(async () => open()), wait: () => passed };
}

const errors = () =>
  screen.messages.filter(([kind]) => kind === 'error').map(([, text]) => text);

describe('useEnhanceUpscale', () => {
  beforeEach(() => {
    screen.messages = [];
    screen.catalog = {
      imageUpscaleModels: [topazImage],
      videoUpscaleModels: [topazVideo, bytedanceVideo],
    };
    api.jobs = [];
    api.library = [];
    api.respond = async () => {};
    api.signIn = async () => {};
  });

  describe('upscaling an image', () => {
    it('starts without a question, says so, and shows the result', async () => {
      const { result } = openLibrary();

      await askForUpscale(result, image);

      expect(screen.messages).toEqual([['info', 'Upscaling image.']]);
      expect(api.jobs).toEqual([
        {
          id: 'image-1',
          options: {
            faceEnhancement: true,
            model: TOPAZ_IMAGE,
            subjectDetection: 'Foreground',
            upscaleFactor: '4x',
          },
          route: 'images',
        },
      ]);
      expect(result.current.upscaleConfirmData).toBeNull();
      expect(result.current.listed).toEqual(['image-1-result']);
    });

    it('marks its source as busy until the API answers', async () => {
      const answer = gate();
      api.respond = answer.wait;
      const { result } = openLibrary();

      await askForUpscale(result, image);
      expect(result.current.upscalingSourceId).toBe('image-1');
      expect(result.current.busy.isUpscaling).toBe(true);
      expect(result.current.getUpscaleAvailability(as(image))).toEqual({
        isAvailable: false,
        reason: 'pending',
      });

      await answer.open();
      expect(result.current.upscalingSourceId).toBeUndefined();
      expect(result.current.busy.isUpscaling).toBe(false);
    });

    it.each([0, 11])('accepts a catalog price of %d credits', async (cost) => {
      screen.catalog.imageUpscaleModels = [{ ...topazImage, cost }];
      const { result } = openLibrary();

      await askForUpscale(result, image);

      expect(result.current.listed).toEqual(['image-1-result']);
    });

    it('says when its model is gone', async () => {
      screen.catalog.imageUpscaleModels = [];
      const { result } = openLibrary();

      await askForUpscale(result, image);

      expect(errors()).toEqual(['Upscale model not available']);
      expect(api.jobs).toEqual([]);
    });
  });

  describe('upscaling a video', () => {
    it('asks for the model, resolution and frame rate first', async () => {
      const { result } = openLibrary();

      await askForUpscale(result);

      expect(result.current.upscaleConfirmData).toEqual({
        cost: 20,
        ingredient: video,
        modelKey: TOPAZ_VIDEO,
        videoModelOptions: [
          {
            cost: 20,
            fps: [15, 24, 30, 60],
            key: TOPAZ_VIDEO,
            label: 'Topaz Video Upscale',
            resolutions: ['720p', '1080p', '4k'],
          },
          {
            cost: 30,
            fps: [24, 30, 60, 120],
            key: BYTEDANCE_VIDEO,
            label: 'ByteDance Video Upscaler',
            resolutions: ['720p', '1080p', '2k', '4k'],
          },
        ],
      });
      expect(api.jobs).toEqual([]);
    });

    it.each<[string, VideoUpscaleSelection | undefined, object]>([
      [
        'the defaults',
        undefined,
        { model: TOPAZ_VIDEO, targetFps: 30, targetResolution: '1080p' },
      ],
      [
        'another model in 4K',
        {
          cost: 30,
          model: BYTEDANCE_VIDEO,
          targetFps: 60,
          targetResolution: '4k',
        },
        { model: BYTEDANCE_VIDEO, targetFps: 60, targetResolution: '4k' },
      ],
      [
        'the price the API quoted for Topaz',
        {
          cost: 3600,
          model: TOPAZ_VIDEO,
          targetFps: 60,
          targetResolution: '4k',
        },
        { model: TOPAZ_VIDEO, targetFps: 60, targetResolution: '4k' },
      ],
    ])('starts with %s and shows the result', async (_, selection, options) => {
      const { result } = openLibrary();
      await askForUpscale(result);

      await confirmUpscale(result, selection);

      expect(api.jobs).toEqual([{ id: 'video-1', options, route: 'videos' }]);
      expect(result.current.upscaleConfirmData).toBeNull();
      expect(result.current.listed).toEqual(['video-1-result']);
    });

    it('offers ByteDance when it is the only active video model', async () => {
      screen.catalog.videoUpscaleModels = [bytedanceVideo];
      const { result } = openLibrary();
      await askForUpscale(result);

      await confirmUpscale(result);

      expect(api.jobs).toMatchObject([{ options: { model: BYTEDANCE_VIDEO } }]);
    });

    it('does not offer ByteDance in place of a Topaz without a price', async () => {
      screen.catalog.videoUpscaleModels = [
        { ...topazVideo, cost: undefined },
        bytedanceVideo,
      ];
      const { result } = openLibrary();

      await askForUpscale(result);

      expect(result.current.upscaleConfirmData).toBeNull();
      expect(errors()).toEqual([
        'Upscale price unavailable. Refresh models before continuing.',
      ]);
    });

    it('leaves models without a price out of the question', async () => {
      screen.catalog.videoUpscaleModels = [
        topazVideo,
        { ...bytedanceVideo, cost: undefined },
      ];
      const { result } = openLibrary();

      await askForUpscale(result);

      expect(
        result.current.upscaleConfirmData?.videoModelOptions?.map(
          ({ key }) => key,
        ),
      ).toEqual([TOPAZ_VIDEO]);
    });

    it('does not switch to another model when the quoted one is removed', async () => {
      const { rerender, result } = openLibrary();
      await askForUpscale(result);

      screen.catalog = {
        ...screen.catalog,
        videoUpscaleModels: [bytedanceVideo],
      };
      rerender({ scopeKey: 'org:brand:actor:session-1' });
      await confirmUpscale(result);

      expect(errors()).toEqual([
        'Upscale model or price changed. Review a new quote before continuing.',
      ]);
      expect(api.jobs).toEqual([]);
    });

    const changed =
      'Upscale model or price changed. Review a new quote before continuing.';
    it.each([
      ['an unknown model', { model: 'unregistered' }, changed],
      ['an unsupported frame rate', { targetFps: 120 }, changed],
      ['an unsupported resolution', { targetResolution: '2k' }, changed],
      ['a price that is not a number', { cost: Number.NaN }, changed],
      [
        'a catalog price that was altered',
        { cost: 1, model: BYTEDANCE_VIDEO },
        changed,
      ],
      [
        'a price that is still loading',
        { cost: null },
        'The upscale price is still loading. Try again in a moment.',
      ],
    ])('refuses %s and charges nothing', async (_case, patch, message) => {
      const { result } = openLibrary();
      await askForUpscale(result);

      await confirmUpscale(result, {
        cost: 20,
        model: TOPAZ_VIDEO,
        targetFps: 30,
        targetResolution: '1080p',
        ...patch,
      });

      expect(errors()).toEqual([message]);
      expect(api.jobs).toEqual([]);
    });

    it('does nothing without a question to confirm', async () => {
      const { result } = openLibrary();

      await confirmUpscale(result);

      expect(api.jobs).toEqual([]);
      expect(screen.messages).toEqual([]);
    });

    it('does not start after the question was dismissed, even from an old button', async () => {
      const { result } = openLibrary();
      await askForUpscale(result);
      const oldConfirm = result.current.executeUpscale;

      act(() => result.current.clearUpscaleConfirm());
      expect(result.current.upscaleConfirmData).toBeNull();
      await act(async () => {
        void oldConfirm();
      });

      expect(api.jobs).toEqual([]);
    });
  });

  describe('enhancing', () => {
    it.each([
      ['image', image, TOPAZ_IMAGE, 'images'],
      ['video', video, TOPAZ_VIDEO, 'videos'],
    ])(
      'starts for an %s without a question and shows the result',
      async (kind, ingredient, model, route) => {
        const { result } = openLibrary();

        await enhance(result, ingredient);

        expect(screen.messages).toEqual([
          ['info', `Enhancing ${kind}.`],
          ['success', 'Enhance started successfully'],
        ]);
        expect(api.jobs).toEqual([
          {
            id: ingredient.id,
            options: {
              category: ingredient.category,
              model,
              parent: ingredient.id,
              prompt: 'Enhance image quality using Topaz AI upscaling',
            },
            route,
          },
        ]);
        expect(result.current.listed).toEqual([`${ingredient.id}-result`]);
      },
    );

    it('reports a failure and lets the person try again', async () => {
      api.respond = async () => {
        throw new Error('provider unavailable');
      };
      const { result } = openLibrary();

      await enhance(result);
      expect(errors()).toEqual(['Failed to enhance ingredient']);
      expect(result.current.listed).toEqual([]);
      expect(result.current.busy.isEnhancing).toBe(false);

      api.respond = async () => {};
      await enhance(result);
      expect(result.current.listed).toEqual(['image-1-result']);
    });
  });

  it('refuses anything that is not an image or a video', async () => {
    const audio = { category: IngredientCategory.AUDIO, id: 'audio-1' };
    const { result } = openLibrary();

    await askForUpscale(result, audio);
    await enhance(result, audio);

    expect(errors()).toEqual([
      'Cannot upscale this ingredient type',
      'Can only enhance images and videos',
    ]);
    expect(result.current.upscaleConfirmData).toBeNull();
  });

  it.each([undefined, null, Number.NaN, Number.POSITIVE_INFINITY, -1])(
    'starts nothing while the image price is %s',
    async (cost) => {
      screen.catalog.imageUpscaleModels = [{ ...topazImage, cost }];
      const { result } = openLibrary();

      await askForUpscale(result, image);
      await enhance(result);

      expect(errors()).toEqual([
        'Upscale price unavailable. Refresh models before continuing.',
        'Enhance price unavailable. Refresh models before continuing.',
      ]);
      expect(api.jobs).toEqual([]);
    },
  );

  describe.each([
    ['upscale', 'Failed to upscale ingredient', askForUpscale],
    ['enhance', 'Failed to enhance ingredient', enhance],
  ])('during an %s', (_operation, failure, start) => {
    it('runs one at a time, on the image it was started for', async () => {
      const answer = gate();
      api.respond = answer.wait;
      const source = { ...image };
      const { result } = openLibrary();

      await start(result, source);
      source.id = 'changed-later';
      await start(result, { ...image, id: 'image-2' });
      await answer.open();

      expect(api.jobs.map(({ id }) => id)).toEqual(['image-1']);
      expect(result.current.listed).toEqual(['image-1-result']);
    });

    it('charges nothing when the model goes away before it is sent, and can start again', async () => {
      const signIn = gate();
      api.signIn = signIn.wait;
      const { rerender, result } = openLibrary();
      const scopeKey = 'org:brand:actor:session-1';

      await start(result, image);
      screen.catalog = { ...screen.catalog, imageUpscaleModels: [] };
      rerender({ scopeKey });
      await signIn.open();
      expect(errors()).toEqual([failure]);
      expect(api.jobs).toEqual([]);

      screen.catalog = { ...screen.catalog, imageUpscaleModels: [topazImage] };
      rerender({ scopeKey });
      await start(result, image);
      expect(result.current.listed).toEqual(['image-1-result']);
    });

    it('charges nothing when the page closes before it is sent', async () => {
      const signIn = gate();
      api.signIn = signIn.wait;
      const { result, unmount } = openLibrary();

      await start(result, image);
      unmount();
      await signIn.open();

      expect(api.jobs).toEqual([]);
    });
  });

  describe('when the person switches to another session', () => {
    const next = { scopeKey: 'org:brand:actor:session-2' };

    it('drops an open question', async () => {
      const { rerender, result } = openLibrary();
      await askForUpscale(result);

      rerender(next);

      expect(result.current.upscaleConfirmData).toBeNull();
    });

    it('sends nothing that was not on its way yet', async () => {
      const signIn = gate();
      api.signIn = signIn.wait;
      const { rerender, result } = openLibrary();

      await askForUpscale(result, image);
      rerender(next);
      await signIn.open();

      expect(api.jobs).toEqual([]);
    });

    it('does not show the result of the earlier session', async () => {
      const answer = gate();
      api.respond = answer.wait;
      const { rerender, result } = openLibrary();

      await askForUpscale(result, image);
      rerender(next);
      expect(result.current.upscalingSourceId).toBeUndefined();
      await answer.open();

      expect(api.library).toEqual(['image-1-result']);
      expect(result.current.listed).toEqual([]);
    });
  });
});
