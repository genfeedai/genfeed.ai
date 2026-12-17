import {
  IngredientCategory,
  IngredientStatus,
  ModelCategory,
  WebSocketEventStatus,
} from '@genfeedai/contracts';
import { MODEL_KEYS } from '@genfeedai/contracts/constants';
import type { IVideo } from '@genfeedai/contracts/interfaces';
import { WebSocketPaths } from '@genfeedai/utils/network/websocket.util';
import { act, render, screen } from '@testing-library/react';
import Masonry from '@ui/display/masonry/Masonry';
import MasonryVideo from '@ui/masonry/video/MasonryVideo';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  confirmProps: null as null | {
    executeExtend?: (selection: {
      cost: number;
      duration: number;
      model: string;
      prompt: string;
    }) => Promise<void>;
    executeTranslate?: (languages: string[]) => Promise<void>;
    extendConfirmData?: { ingredient?: { id?: string } } | null;
    translateIngredient?: { id?: string } | null;
  },
  handlersById: new Map<
    string,
    {
      handleExtend?: (v: IVideo) => void;
      handleTranslate?: (v: IVideo) => void;
    }
  >(),
  listeners: new Map<string, (event: { status: string }) => void>(),
  postExtend: vi.fn(),
  postTranslate: vi.fn(),
}));

const videoModel = {
  category: ModelCategory.VIDEO,
  cost: 10,
  defaultDuration: 8,
  durations: [5, 8],
  key: MODEL_KEYS.REPLICATE_GOOGLE_VEO_3_1,
  label: 'Veo',
  maxOutputs: 1,
  maxReferences: 1,
};

vi.mock(
  '@genfeedai/contexts/providers/global-modals/global-modals.context',
  () => ({
    useOptionalConfirmModal: () => ({ openConfirm: vi.fn() }),
  }),
);
vi.mock('@genfeedai/contexts/user/brand-context/brand-context', () => ({
  useBrand: () => ({ brand: { id: 'brand-1', organization: 'org-1' } }),
}));
vi.mock('@genfeedai/hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: () => vi.fn(),
}));
vi.mock('@genfeedai/hooks/data/elements/use-elements/use-elements', () => ({
  useElements: () => ({
    imageUpscaleModels: [],
    videoModels: [videoModel],
    videoUpscaleModels: [],
  }),
}));
vi.mock(
  '@genfeedai/hooks/data/ingredients/use-ingredient-services/use-ingredient-services',
  () => ({
    useIngredientServices: () => ({
      getImagesService: vi.fn(),
      getVideosService: async () => ({
        postExtend: mocks.postExtend,
        postTranslate: mocks.postTranslate,
      }),
    }),
  }),
);
vi.mock(
  '@genfeedai/hooks/data/personas/use-character-reference-delete-warning/use-character-reference-delete-warning',
  () => ({
    useCharacterReferenceDeleteWarning: () => vi.fn(),
  }),
);
vi.mock('@genfeedai/hooks/navigation/use-org-url', () => ({
  useOrgUrl: () => ({ href: (path: string) => `/acme${path}` }),
}));
vi.mock('@genfeedai/hooks/utils/use-socket-manager/use-socket-manager', () => ({
  useSocketManager: () => ({
    subscribe: (path: string, handler: (event: { status: string }) => void) => {
      mocks.listeners.set(path, handler);
      return () => mocks.listeners.delete(path);
    },
  }),
}));
vi.mock(
  '@genfeedai/hooks/ui/ingredient/use-repost-variant/use-repost-variant',
  () => ({
    useRepostVariant: () => ({
      clearRepostVariant: vi.fn(),
      executeRepostVariant: vi.fn(),
      handleRepostVariant: vi.fn(),
      isAwaitingVersions: false,
      repostVariantIngredient: null,
    }),
  }),
);
vi.mock('@genfeedai/hooks/media/video-utils/video.utils', () => ({
  stopAndResetVideo: vi.fn(),
}));
vi.mock('@genfeedai/hooks/media/use-authorized-media-preview', () => ({
  useAuthorizedMediaPreview: () => null,
}));
vi.mock('@genfeedai/utils/media/reference.util', () => ({
  resolveIngredientReferenceUrl: () => '',
}));
vi.mock('@genfeedai/services/core/notifications.service', () => ({
  NotificationsService: {
    getInstance: () => ({
      error: vi.fn(),
      info: vi.fn(),
      success: vi.fn(),
      warning: vi.fn(),
    }),
  },
}));
vi.mock('@ui/masonry/shared/MasonryBrandLogo', () => ({
  default: () => null,
}));
vi.mock('@ui/masonry/shared/MasonryConfirmBridge', () => ({
  default: (props: {
    executeExtend?: (selection: {
      cost: number;
      duration: number;
      model: string;
      prompt: string;
    }) => Promise<void>;
    executeTranslate?: (languages: string[]) => Promise<void>;
    extendConfirmData?: { ingredient?: { id?: string } } | null;
    translateIngredient?: { id?: string } | null;
  }) => {
    if (props.extendConfirmData || props.translateIngredient) {
      mocks.confirmProps = props;
    }
    return null;
  },
}));
vi.mock('@ui/masonry/video/MasonryVideoActionsBar', () => ({
  default: ({
    handlers,
    video,
  }: {
    handlers?: {
      handleExtend?: (v: IVideo) => void;
      handleTranslate?: (v: IVideo) => void;
    };
    video: IVideo;
  }) => {
    if (handlers) {
      mocks.handlersById.set(video.id, handlers);
    }
    return <div data-testid={`video-actions-${video.id}`} />;
  },
}));
vi.mock('@ui/masonry/video/MasonryVideoMediaArea', () => ({
  default: ({ video }: { video: IVideo }) => (
    <div data-testid={`video-media-${video.id}`} />
  ),
}));
vi.mock('@ui/drag-drop/draggable/DraggableIngredient', () => ({
  default: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
vi.mock('@ui/drag-drop/zone-ingredient/DropZoneIngredient', () => ({
  default: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@ui/tests/next-intl.stub');
  return { useLocale: () => 'en', useTranslations: translateFromCatalog };
});

describe('MasonryVideo action pinning inside virtualized Masonry', () => {
  const originalClientWidth = Object.getOwnPropertyDescriptor(
    HTMLElement.prototype,
    'clientWidth',
  );
  const originalGetBoundingClientRect =
    HTMLElement.prototype.getBoundingClientRect;

  beforeEach(() => {
    mocks.confirmProps = null;
    mocks.handlersById.clear();
    mocks.listeners.clear();
    mocks.postExtend.mockReset();
    mocks.postTranslate.mockReset();
  });

  afterEach(() => {
    if (originalClientWidth) {
      Object.defineProperty(
        HTMLElement.prototype,
        'clientWidth',
        originalClientWidth,
      );
    } else {
      Reflect.deleteProperty(HTMLElement.prototype, 'clientWidth');
    }
    HTMLElement.prototype.getBoundingClientRect = originalGetBoundingClientRect;
    vi.unstubAllGlobals();
  });

  function stubScrollableGrid(): (top: number) => void {
    let scrollY = 0;
    Object.defineProperty(window, 'innerWidth', {
      configurable: true,
      value: 1200,
      writable: true,
    });
    Object.defineProperty(window, 'innerHeight', {
      configurable: true,
      value: 800,
      writable: true,
    });
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      cb(0);
      return 1;
    });
    vi.stubGlobal('cancelAnimationFrame', vi.fn());

    Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
      configurable: true,
      get() {
        return (this as HTMLElement).dataset?.masonryLayout === 'ordered'
          ? 1200
          : 0;
      },
    });
    HTMLElement.prototype.getBoundingClientRect = function () {
      if (this.dataset?.masonryLayout === 'ordered') {
        return {
          bottom: 15_092 - scrollY,
          height: 15_092,
          left: 0,
          right: 1200,
          toJSON: () => ({}),
          top: -scrollY,
          width: 1200,
          x: 0,
          y: -scrollY,
        };
      }
      return {
        bottom: 0,
        height: 0,
        left: 0,
        right: 0,
        toJSON: () => ({}),
        top: 0,
        width: 0,
        x: 0,
        y: 0,
      };
    };

    return (top) => {
      scrollY = top;
      act(() => {
        window.dispatchEvent(new Event('scroll'));
      });
    };
  }

  function renderVideoGrid() {
    const onRefresh = vi.fn();
    const videos: IVideo[] = Array.from(
      { length: 200 },
      (_, index) =>
        ({
          category: IngredientCategory.VIDEO,
          id: `video-${index}`,
          ingredientUrl: `https://cdn.test/video-${index}.mp4`,
          metadata: { height: 1000, width: 1000 },
          status: IngredientStatus.GENERATED,
        }) as unknown as IVideo,
    );

    render(
      <Masonry
        getItemAspectRatio={() => '1 / 1'}
        getItemKey={(video) => video.id}
        items={videos}
        overscanPx={400}
        renderItem={(video) => (
          <MasonryVideo isActionsEnabled onRefresh={onRefresh} video={video} />
        )}
      />,
    );

    expect(screen.getByTestId('video-media-video-0')).toBeInTheDocument();
    expect(screen.getByTestId('video-media-video-1')).toBeInTheDocument();

    return { onRefresh, videos };
  }

  it('keeps a MasonryVideo tile mounted while a deferred video extension POST is pending across scroll and runs onRefresh on resolve', async () => {
    const scrollTo = stubScrollableGrid();

    let resolvePost: ((value: { id: string }) => void) | undefined;
    mocks.postExtend.mockImplementationOnce(
      () =>
        new Promise<{ id: string }>((resolve) => {
          resolvePost = resolve;
        }),
    );

    const { onRefresh, videos } = renderVideoGrid();

    // Open extend confirmation on video-0 and start the deferred POST
    act(() => {
      mocks.handlersById.get('video-0')?.handleExtend?.(videos[0]);
    });
    expect(mocks.confirmProps?.extendConfirmData?.ingredient?.id).toBe(
      'video-0',
    );

    let pendingExtend: Promise<void> | undefined;
    await act(async () => {
      pendingExtend = mocks.confirmProps?.executeExtend?.({
        cost: 11,
        duration: 8,
        model: MODEL_KEYS.REPLICATE_GOOGLE_VEO_3_1,
        prompt: 'Continue the scene',
      });
    });
    expect(mocks.postExtend).toHaveBeenCalledTimes(1);

    // Scroll far away while the extend POST is still pending:
    // video-1 unmounts, while pinned video-0 stays mounted so isMounted stays true!
    scrollTo(9060);

    expect(screen.queryByTestId('video-media-video-1')).not.toBeInTheDocument();
    expect(screen.getByTestId('video-media-video-0')).toBeInTheDocument();

    // Resolve the deferred POST -> onRefresh runs, then video-0 unpins and unmounts!
    await act(async () => {
      resolvePost?.({ id: 'extended-video-0' });
      await pendingExtend;
    });

    expect(onRefresh).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('video-media-video-0')).not.toBeInTheDocument();
  });

  it('keeps a translated tile mounted until its dubbed version ends, then refreshes', async () => {
    const scrollTo = stubScrollableGrid();
    mocks.postTranslate.mockResolvedValueOnce({
      unconfirmedIds: [],
      versions: [{ id: 'dubbed-video-0', language: 'de' }],
    });
    const { onRefresh, videos } = renderVideoGrid();

    act(() => {
      mocks.handlersById.get('video-0')?.handleTranslate?.(videos[0]);
    });
    await act(async () => {
      await mocks.confirmProps?.executeTranslate?.(['de']);
    });
    expect(onRefresh).toHaveBeenCalledTimes(1);

    scrollTo(9060);
    expect(screen.queryByTestId('video-media-video-1')).not.toBeInTheDocument();
    expect(screen.getByTestId('video-media-video-0')).toBeInTheDocument();

    act(() => {
      mocks.listeners.get(WebSocketPaths.video('dubbed-video-0'))?.({
        status: WebSocketEventStatus.COMPLETED,
      });
    });
    expect(onRefresh).toHaveBeenCalledTimes(2);
    expect(screen.queryByTestId('video-media-video-0')).not.toBeInTheDocument();
  });
});
