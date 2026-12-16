import { useAgentChatStore } from '@genfeedai/agent';
import '@testing-library/jest-dom/vitest';
import {
  EditorTrackType,
  IngredientCategory,
  IngredientFormat,
} from '@genfeedai/contracts';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { type Ref, useImperativeHandle } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ANALYTICS_EVENTS } from '@/lib/analytics';
import {
  createEditorSaveOutbox,
  EDITOR_SAVE_OUTBOX_STORAGE_PREFIX,
  serializeEditorProjectContent,
} from '@/lib/studio-editor/editor-save-outbox';
import type { EditorPreviewRef } from '@/features/studio/editor/EditorPreview';
import EditorPageContent from './editor-page-content';
import {
  EDITOR_SAVE_DEBOUNCE_MS,
  EDITOR_SAVE_MAX_WAIT_MS,
} from './useEditorPageContent';

const outboxState = vi.hoisted(() => ({
  current: null as ReturnType<
    typeof import('@/lib/studio-editor/editor-save-outbox').createEditorSaveOutbox
  > | null,
}));

const mocks = vi.hoisted(() => ({
  captureAnalyticsEvent: vi.fn(),
  duplicate: vi.fn(),
  error: vi.fn(),
  findById: vi.fn(),
  href: vi.fn((path: string) => `/org/acme/brand/demo${path}`),
  info: vi.fn(),
  openConfirm: vi.fn(),
  openGallery: vi.fn(),
  pause: vi.fn(),
  play: vi.fn(),
  push: vi.fn(),
  renderProject: vi.fn(),
  seekToFrame: vi.fn(),
  success: vi.fn(),
  update: vi.fn(),
}));

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@/../tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});

// A fresh outbox per test: the app-wide one outlives a page on purpose, so it
// would otherwise carry queued writes from one test into the next.
vi.mock('@/lib/studio-editor/editor-save-outbox', async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import('@/lib/studio-editor/editor-save-outbox')
    >();
  return {
    ...actual,
    get editorSaveOutbox() {
      return outboxState.current;
    },
  };
});

vi.mock('@hooks/auth/use-auth-identity/use-auth-identity', () => ({
  useAuthIdentity: () => ({ isLoaded: true, userId: 'user-1' }),
}));

vi.mock('@contexts/user/brand-context/brand-context', () => ({
  useBrandId: () => 'brand-1',
}));

vi.mock('@hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: () => async () => ({
    duplicate: mocks.duplicate,
    findById: mocks.findById,
    render: mocks.renderProject,
    update: mocks.update,
  }),
}));

vi.mock('@hooks/navigation/use-org-url', () => ({
  useOrgUrl: () => ({
    href: mocks.href,
  }),
}));

vi.mock(
  '@genfeedai/contexts/providers/global-modals/global-modals.hooks',
  () => ({
    useConfirmModal: () => ({
      openConfirm: mocks.openConfirm,
    }),
    useGalleryModal: () => ({
      openGallery: mocks.openGallery,
    }),
  }),
);

vi.mock('@services/core/environment.service', () => ({
  EnvironmentService: {
    ingredientsEndpoint: 'https://cdn.example.test',
  },
}));

vi.mock('@services/core/logger.service', () => ({
  logger: {
    error: mocks.error,
    info: mocks.info,
  },
}));

vi.mock('@services/core/notifications.service', () => ({
  NotificationsService: {
    getInstance: () => ({
      error: mocks.error,
      success: mocks.success,
    }),
  },
}));

vi.mock('@/lib/analytics', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/analytics')>()),
  captureAnalyticsEvent: mocks.captureAnalyticsEvent,
}));

vi.mock('next/navigation', () => ({
  usePathname: () => '/',
  useRouter: () => ({
    push: mocks.push,
  }),
}));

vi.mock('./EditorToolbar', () => ({
  default: ({
    canRedo,
    canUndo,
    currentFrame,
    format,
    isDirty,
    isPlaying,
    isReadOnly,
    isRendering,
    onAddAudioTrack,
    onAddVideoTrack,
    onBack,
    onFormatChange,
    onPlayPause,
    onRedo,
    onRender,
    onSave,
    onUndo,
    onSeekEnd,
    onSeekStart,
    onStepBack,
    onStepForward,
    onZoomChange,
    projectName,
    saveStatus,
  }: {
    canRedo: boolean;
    canUndo: boolean;
    currentFrame: number;
    format: IngredientFormat;
    isDirty: boolean;
    isPlaying: boolean;
    isReadOnly: boolean;
    isRendering: boolean;
    onAddAudioTrack: () => void;
    onAddVideoTrack: () => void;
    onBack: () => void;
    onFormatChange: (format: IngredientFormat) => void;
    onPlayPause: () => void;
    onRedo: () => void;
    onRender: () => void;
    onSave: () => void;
    onUndo: () => void;
    onSeekEnd: () => void;
    onSeekStart: () => void;
    onStepBack: () => void;
    onStepForward: () => void;
    onZoomChange: (zoom: number) => void;
    projectName: string;
    saveStatus: string;
  }) => (
    <section aria-label="toolbar">
      <div>{projectName}</div>
      <div>format:{format}</div>
      <div>frame:{currentFrame}</div>
      <div>dirty:{String(isDirty)}</div>
      <div>playing:{String(isPlaying)}</div>
      <div>readOnly:{String(isReadOnly)}</div>
      <div>rendering:{String(isRendering)}</div>
      <div>save:{saveStatus}</div>
      <div>canUndo:{String(canUndo)}</div>
      <div>canRedo:{String(canRedo)}</div>
      <button type="button" onClick={onUndo}>
        Undo
      </button>
      <button type="button" onClick={onRedo}>
        Redo
      </button>
      <button type="button" onClick={onBack}>
        Back
      </button>
      <button type="button" onClick={onPlayPause}>
        Play Pause
      </button>
      <button type="button" onClick={onSeekStart}>
        Seek Start
      </button>
      <button type="button" onClick={onSeekEnd}>
        Seek End
      </button>
      <button type="button" onClick={onStepBack}>
        Step Back
      </button>
      <button type="button" onClick={onStepForward}>
        Step Forward
      </button>
      <button type="button" onClick={() => onZoomChange(4)}>
        Zoom
      </button>
      <button
        type="button"
        onClick={() => onFormatChange(IngredientFormat.PORTRAIT)}
      >
        Portrait
      </button>
      <button type="button" onClick={onAddVideoTrack}>
        Add Video
      </button>
      <button type="button" onClick={onAddAudioTrack}>
        Add Audio
      </button>
      <button type="button" onClick={onSave}>
        Save
      </button>
      <button type="button" onClick={onRender}>
        Render
      </button>
    </section>
  ),
}));

vi.mock('@/features/studio/editor/EditorPreview', () => ({
  default: ({
    onFrameChange,
    onPlayingChange,
    ref,
  }: {
    onFrameChange: (frame: number) => void;
    onPlayingChange: (isPlaying: boolean) => void;
    ref?: Ref<EditorPreviewRef>;
  }) => {
    useImperativeHandle(ref, () => ({
      getCurrentFrame: () => 0,
      pause: mocks.pause,
      play: mocks.play,
      seekToFrame: mocks.seekToFrame,
      toggle: vi.fn(),
    }));

    return (
      <section aria-label="preview">
        <button type="button" onClick={() => onFrameChange(42)}>
          Preview Frame
        </button>
        <button type="button" onClick={() => onPlayingChange(true)}>
          Preview Playing
        </button>
      </section>
    );
  },
}));

// The workspace shell owns the host and the Context tab; render the inspector
// inline so these tests drive the same panels the operator sees there.
vi.mock('@contexts/ui/context-sidebar-context', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('@contexts/ui/context-sidebar-context')
  >()),
  ContextSidebarPanel: ({
    children,
    selection,
  }: {
    children: React.ReactNode;
    selection: { id: string; origin?: string };
  }) => (
    <aside
      aria-label="inspector"
      data-origin={selection.origin}
      data-selection-id={selection.id}
    >
      {children}
    </aside>
  ),
}));

vi.mock('./EditorTextPanel', () => ({
  default: ({
    onAddTextTrack,
    onClipSelect,
    onTrackUpdate,
  }: {
    onAddTextTrack: (track: unknown) => void;
    onClipSelect: (trackId: string, clipId: string) => void;
    onTrackUpdate: (trackId: string, updates: unknown) => void;
  }) => (
    <section aria-label="text-panel">
      <button
        type="button"
        onClick={() =>
          onAddTextTrack({
            clips: [],
            id: 'text-track',
            isLocked: false,
            isMuted: false,
            name: 'Text 1',
            type: EditorTrackType.TEXT,
          })
        }
      >
        Add Text Track
      </button>
      <button
        type="button"
        onClick={() => onTrackUpdate('video-track', { isMuted: true })}
      >
        Mute Track
      </button>
      <button
        type="button"
        onClick={() => onClipSelect('video-track', 'clip-1')}
      >
        Select Clip
      </button>
    </section>
  ),
}));

vi.mock('./EditorTimeline', () => ({
  default: ({
    onClipMove,
    onClipResize,
    onClipSelect,
    onSeek,
    onTrackUpdate,
  }: {
    onClipMove: (trackId: string, clipId: string, frame: number) => void;
    onClipResize: (
      trackId: string,
      clipId: string,
      duration: number,
      fromStart: boolean,
    ) => void;
    onClipSelect: (trackId: string, clipId: string) => void;
    onSeek: (frame: number) => void;
    onTrackUpdate: (trackId: string, updates: unknown) => void;
  }) => (
    <section aria-label="timeline">
      <button type="button" onClick={() => onSeek(12)}>
        Timeline Seek
      </button>
      <button
        type="button"
        onClick={() => onTrackUpdate('video-track', { isLocked: true })}
      >
        Lock Track
      </button>
      <button
        type="button"
        onClick={() => onClipMove('video-track', 'clip-1', 45)}
      >
        Move Clip
      </button>
      <button
        type="button"
        onClick={() => onClipResize('video-track', 'clip-1', 30, false)}
      >
        Resize Clip End
      </button>
      <button
        type="button"
        onClick={() => onClipResize('video-track', 'clip-1', 20, true)}
      >
        Resize Clip Start
      </button>
      <button
        type="button"
        onClick={() => onClipSelect('video-track', 'clip-1')}
      >
        Timeline Select
      </button>
    </section>
  ),
}));

vi.mock('./EditorEffectsPanel', () => ({
  default: ({
    onTrackUpdate,
  }: {
    onTrackUpdate: (trackId: string, updates: unknown) => void;
  }) => (
    <section aria-label="effects">
      <button
        type="button"
        onClick={() => onTrackUpdate('video-track', { effects: ['blur'] })}
      >
        Add Effect
      </button>
    </section>
  ),
}));

vi.mock('./EditorPropertiesPanel', () => ({
  default: ({
    onTrackUpdate,
  }: {
    onTrackUpdate: (trackId: string, updates: unknown) => void;
  }) => (
    <section aria-label="properties">
      <button
        type="button"
        onClick={() => onTrackUpdate('video-track', { volume: 50 })}
      >
        Set Volume
      </button>
    </section>
  ),
}));

function makeProject(overrides: Record<string, unknown> = {}) {
  return {
    brand: 'brand-1',
    createdAt: '2026-01-01T00:00:00.000Z',
    id: 'editor-123',
    isDeleted: false,
    isLocked: false,
    name: 'Launch Reel',
    organization: 'org-1',
    settings: {
      backgroundColor: '#000000',
      format: IngredientFormat.LANDSCAPE,
      fps: 30,
      height: 1080,
      width: 1920,
    },
    totalDurationFrames: 120,
    tracks: [
      {
        clips: [
          {
            durationFrames: 60,
            effects: [],
            id: 'clip-1',
            ingredientId: 'video-1',
            ingredientUrl: 'https://cdn.example.test/videos/video-1',
            sourceEndFrame: 60,
            sourceStartFrame: 0,
            startFrame: 0,
            thumbnailUrl: 'thumb.jpg',
          },
        ],
        id: 'video-track',
        isLocked: false,
        isMuted: false,
        name: 'Video 1',
        type: EditorTrackType.VIDEO,
        volume: 100,
      },
    ],
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

async function renderLoadedEditor(project = makeProject()) {
  mocks.findById.mockResolvedValue(project);
  render(<EditorPageContent projectId="editor-123" />);
  expect(await screen.findByText('Launch Reel')).toBeVisible();
}

function makeStorage() {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (key: string) => data.get(key) ?? null,
    removeItem: (key: string) => {
      data.delete(key);
    },
    setItem: (key: string, value: string) => {
      data.set(key, value);
    },
  };
}

function contentOf(project: ReturnType<typeof makeProject>) {
  return {
    name: project.name,
    settings: project.settings,
    totalDurationFrames: project.totalDurationFrames,
    tracks: project.tracks,
  };
}

let storage: ReturnType<typeof makeStorage>;

describe('EditorPageContent', () => {
  beforeEach(() => {
    useAgentChatStore.getState().setPageContext(null);
    vi.clearAllMocks();
    storage = makeStorage();
    outboxState.current = createEditorSaveOutbox({
      getStorage: () => storage,
      retryBaseMs: 60_000,
    });
    mocks.findById.mockResolvedValue(makeProject());
    mocks.renderProject.mockResolvedValue({ jobId: 'render-1' });
    mocks.update.mockResolvedValue(makeProject());
  });

  it('loads the editor and drives timeline, panels, playback, save, and render actions', async () => {
    await renderLoadedEditor();

    expect(mocks.findById).toHaveBeenCalledWith('editor-123');
    expect(mocks.captureAnalyticsEvent).toHaveBeenCalledWith(
      ANALYTICS_EVENTS.STUDIO_EDITOR_OPENED,
      { surface: 'canvas' },
    );

    fireEvent.click(screen.getByRole('button', { name: 'Play Pause' }));
    expect(mocks.play).toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Preview Playing' }));
    expect(await screen.findByText('playing:true')).toBeVisible();

    fireEvent.click(screen.getByRole('button', { name: 'Play Pause' }));
    expect(mocks.pause).toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Preview Frame' }));
    expect(await screen.findByText('frame:42')).toBeVisible();

    fireEvent.click(screen.getByRole('button', { name: 'Seek Start' }));
    fireEvent.click(screen.getByRole('button', { name: 'Seek End' }));
    fireEvent.click(screen.getByRole('button', { name: 'Step Back' }));
    fireEvent.click(screen.getByRole('button', { name: 'Step Forward' }));
    fireEvent.click(screen.getByRole('button', { name: 'Timeline Seek' }));
    expect(mocks.seekToFrame).toHaveBeenCalledWith(0);
    expect(mocks.seekToFrame).toHaveBeenCalledWith(119);
    expect(mocks.seekToFrame).toHaveBeenCalledWith(118);
    expect(mocks.seekToFrame).toHaveBeenCalledWith(119);
    expect(mocks.seekToFrame).toHaveBeenCalledWith(12);

    fireEvent.click(screen.getByRole('button', { name: 'Portrait' }));
    expect(
      await screen.findByText(`format:${IngredientFormat.PORTRAIT}`),
    ).toBeVisible();
    expect(await screen.findByText('dirty:true')).toBeVisible();

    fireEvent.click(screen.getByRole('button', { name: 'Add Text Track' }));
    fireEvent.click(screen.getByRole('button', { name: 'Mute Track' }));
    fireEvent.click(screen.getByRole('button', { name: 'Select Clip' }));
    fireEvent.click(screen.getByRole('button', { name: 'Lock Track' }));
    fireEvent.click(screen.getByRole('button', { name: 'Move Clip' }));
    fireEvent.click(screen.getByRole('button', { name: 'Resize Clip End' }));
    fireEvent.click(screen.getByRole('button', { name: 'Resize Clip Start' }));
    fireEvent.click(screen.getByRole('button', { name: 'Timeline Select' }));
    fireEvent.click(screen.getByRole('button', { name: 'Add Effect' }));
    fireEvent.click(screen.getByRole('button', { name: 'Set Volume' }));

    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => {
      expect(mocks.update).toHaveBeenCalledWith(
        'editor-123',
        expect.objectContaining({
          name: 'Launch Reel',
          totalDurationFrames: expect.any(Number),
          tracks: expect.any(Array),
        }),
        { isKeepalive: false },
      );
      expect(mocks.success).toHaveBeenCalledWith('Project saved');
    });

    fireEvent.click(screen.getByRole('button', { name: 'Render' }));
    await waitFor(() => {
      expect(mocks.renderProject).toHaveBeenCalledWith('editor-123');
      expect(mocks.success).toHaveBeenCalledWith(
        'Render started! Check the gallery for the output.',
      );
    });
  });

  it('tells the agent which project is open once it has loaded', async () => {
    await renderLoadedEditor();

    // The context is applied by an effect after the project renders.
    await waitFor(() => {
      expect(useAgentChatStore.getState().pageContext?.creativeApp).toEqual({
        app: 'editor',
        openProjectId: 'editor-123',
        projects: [{ id: 'editor-123', title: 'Launch Reel' }],
      });
    });
  });

  it('opens the inspector on the clip the operator picks', async () => {
    await renderLoadedEditor();

    const inspector = screen.getByRole('complementary', { name: 'inspector' });
    expect(inspector).toHaveAttribute('data-origin', 'automatic');

    fireEvent.click(screen.getByRole('button', { name: 'Select Clip' }));

    expect(inspector).toHaveAttribute('data-origin', 'user');
    expect(inspector).toHaveAttribute('data-selection-id', 'clip-1');
  });

  it('adds a video track from the gallery callback', async () => {
    await renderLoadedEditor();

    fireEvent.click(screen.getByRole('button', { name: 'Add Video' }));
    expect(mocks.openGallery).toHaveBeenCalledWith(
      expect.objectContaining({
        category: IngredientCategory.VIDEO,
        title: 'Select Video',
      }),
    );
    act(() => {
      mocks.openGallery.mock.calls.at(-1)?.[0].onSelect([
        {
          id: 'video-2',
          metadataDuration: 4,
          thumbnailUrl: 'video-thumb.jpg',
        },
      ]);
    });

    await waitFor(() => expect(screen.getByText('dirty:true')).toBeVisible());

    expect(screen.getByText('dirty:true')).toBeVisible();
  });

  it('keeps the signed URL of a gallery video and sound on the clips it adds', async () => {
    await renderLoadedEditor();

    fireEvent.click(screen.getByRole('button', { name: 'Add Video' }));
    act(() => {
      mocks.openGallery.mock.calls.at(-1)?.[0].onSelect([
        {
          id: 'video-2',
          ingredientUrl: 'https://cdn.example.test/signed-video?sig=1',
          metadataDuration: 4,
        },
      ]);
    });
    fireEvent.click(screen.getByRole('button', { name: 'Add Audio' }));
    act(() => {
      mocks.openGallery.mock.calls.at(-1)?.[0].onSelect([
        {
          id: 'audio-1',
          ingredientUrl: 'https://cdn.example.test/signed-audio?sig=1',
          metadataDuration: 8,
        },
      ]);
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(mocks.update).toHaveBeenCalled());
    const saved = mocks.update.mock.calls.at(-1)?.[1] as {
      tracks: Array<{
        clips: Array<{ ingredientId: string; ingredientUrl: string }>;
      }>;
    };
    const clipUrls = Object.fromEntries(
      saved.tracks
        .flatMap((track) => track.clips)
        .map((clip) => [clip.ingredientId, clip.ingredientUrl]),
    );
    expect(clipUrls['video-2']).toBe(
      'https://cdn.example.test/signed-video?sig=1',
    );
    expect(clipUrls['audio-1']).toBe(
      'https://cdn.example.test/signed-audio?sig=1',
    );
  });

  it('adds an audio track from the gallery callback', async () => {
    await renderLoadedEditor();

    fireEvent.click(screen.getByRole('button', { name: 'Add Audio' }));
    expect(mocks.openGallery).toHaveBeenCalledWith(
      expect.objectContaining({
        category: IngredientCategory.MUSIC,
        title: 'Select Music',
      }),
    );
    act(() => {
      mocks.openGallery.mock.calls.at(-1)?.[0].onSelect([
        {
          id: 'audio-1',
          metadataDuration: 8,
        },
      ]);
    });

    await waitFor(() => expect(screen.getByText('dirty:true')).toBeVisible());
  });

  it('saves pending edits on the way out and only asks when a save failed', async () => {
    await renderLoadedEditor();

    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(mocks.push).toHaveBeenCalledWith('/org/acme/brand/demo/editor');
    expect(mocks.update).not.toHaveBeenCalled();

    // A pending edit is handed to the save queue, not dropped or confirmed.
    fireEvent.click(screen.getByRole('button', { name: 'Add Text Track' }));
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(mocks.openConfirm).not.toHaveBeenCalled();
    await waitFor(() => expect(mocks.update).toHaveBeenCalledTimes(1));
    expect(mocks.push).toHaveBeenCalledTimes(2);

    // After a failed save, leaving asks first.
    mocks.update.mockRejectedValue(
      Object.assign(new Error('Internal'), { status: 500 }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Mute Track' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('save:failed')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));

    expect(mocks.openConfirm).toHaveBeenCalledWith(
      expect.objectContaining({
        confirmLabel: 'Leave',
        label: 'Unsaved Changes',
      }),
    );
    expect(mocks.push).toHaveBeenCalledTimes(2);
    mocks.openConfirm.mock.calls.at(-1)?.[0].onConfirm();
    expect(mocks.push).toHaveBeenCalledTimes(3);
  });

  it('supports keyboard shortcuts without hijacking form inputs', async () => {
    await renderLoadedEditor();

    // The shortcut handler is attached by a useEffect (passive-effect phase:
    // window.addEventListener('keydown', ...) in useEditorPageContent). That
    // phase can flush AFTER findByText('Launch Reel') resolves, so the very
    // first synthetic keydown may land before the listener exists and be
    // dropped entirely — the deploy-gate failure showed only 3 of 4 seeks, with
    // the first ArrowRight→seek(1) missing (calls were [0, 0, 119]). The
    // previewRef itself (useImperativeHandle → layout-effect) is wired earlier,
    // so this is a listener-registration race, not a ref-population one. Probe
    // with Home (deterministic seek to 0) until the handler responds — proving
    // both listener and ref are live — then reset for the real assertions. The
    // component is not racy in production: the listener attaches before any human
    // could press a key; only the synchronous test needs this settle.
    await waitFor(() => {
      fireEvent.keyDown(window, { key: 'Home' });
      expect(mocks.seekToFrame).toHaveBeenCalledWith(0);
    });
    mocks.seekToFrame.mockClear();

    fireEvent.keyDown(window, { key: 'ArrowRight' });
    fireEvent.keyDown(window, { key: 'ArrowLeft', shiftKey: true });
    fireEvent.keyDown(window, { key: 'Home' });
    fireEvent.keyDown(window, { key: 'End' });
    fireEvent.keyDown(window, { key: ' ', code: 'Space' });

    const input = document.createElement('input');
    document.body.appendChild(input);
    fireEvent.keyDown(input, { key: 'ArrowRight' });

    expect(mocks.seekToFrame).toHaveBeenCalledWith(1);
    expect(mocks.seekToFrame).toHaveBeenCalledWith(0);
    expect(mocks.seekToFrame).toHaveBeenCalledWith(119);
    expect(mocks.play).toHaveBeenCalled();
    input.remove();
  });

  it('shows the not found state', async () => {
    mocks.findById.mockResolvedValue(null);
    render(<EditorPageContent projectId="missing-project" />);

    expect(await screen.findByText('Project not found')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Go Back' }));
    expect(mocks.push).toHaveBeenCalledWith('/org/acme/brand/demo/editor');
  });

  describe('locked template projects', () => {
    afterEach(() => {
      vi.useRealTimers();
    });

    it('opens a locked project read-only and never attempts a save', async () => {
      await renderLoadedEditor(makeProject({ isLocked: true }));
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });

      const banner = screen.getByRole('status');
      expect(banner).toHaveTextContent('This project is read-only');
      expect(banner).toHaveTextContent('approved composition template');
      expect(screen.getByText('readOnly:true')).toBeVisible();

      fireEvent.click(screen.getByRole('button', { name: 'Portrait' }));
      fireEvent.click(screen.getByRole('button', { name: 'Add Text Track' }));
      fireEvent.click(screen.getByRole('button', { name: 'Mute Track' }));
      fireEvent.click(screen.getByRole('button', { name: 'Move Clip' }));
      fireEvent.click(screen.getByRole('button', { name: 'Resize Clip End' }));
      fireEvent.click(screen.getByRole('button', { name: 'Add Effect' }));
      fireEvent.click(screen.getByRole('button', { name: 'Set Volume' }));
      fireEvent.click(screen.getByRole('button', { name: 'Add Video' }));
      fireEvent.click(screen.getByRole('button', { name: 'Add Audio' }));
      fireEvent.click(screen.getByRole('button', { name: 'Save' }));
      fireEvent.click(screen.getByRole('button', { name: 'Render' }));
      fireEvent.keyDown(window, { key: 's', metaKey: true });

      act(() => {
        vi.advanceTimersByTime(31_000);
      });
      vi.useRealTimers();

      expect(screen.getByText('dirty:false')).toBeVisible();
      expect(
        screen.getByText(`format:${IngredientFormat.LANDSCAPE}`),
      ).toBeVisible();
      expect(mocks.openGallery).not.toHaveBeenCalled();
      expect(mocks.update).not.toHaveBeenCalled();
      expect(mocks.renderProject).not.toHaveBeenCalled();

      // Seeking stays available while the project is locked.
      fireEvent.click(screen.getByRole('button', { name: 'Timeline Seek' }));
      expect(mocks.seekToFrame).toHaveBeenCalledWith(12);
    });

    it('duplicates a locked project and opens the editable copy', async () => {
      mocks.duplicate.mockResolvedValue(
        makeProject({ id: 'editor-copy', name: 'Launch Reel (copy)' }),
      );
      await renderLoadedEditor(makeProject({ isLocked: true }));

      fireEvent.click(
        screen.getByRole('button', { name: 'Duplicate to edit' }),
      );

      await waitFor(() => {
        expect(mocks.duplicate).toHaveBeenCalledWith('editor-123');
        expect(mocks.push).toHaveBeenCalledWith(
          '/org/acme/brand/demo/editor/editor-copy',
        );
      });
    });

    it('reports a failed duplicate without leaving the locked project', async () => {
      mocks.duplicate.mockRejectedValue(new Error('network down'));
      await renderLoadedEditor(makeProject({ isLocked: true }));

      fireEvent.click(
        screen.getByRole('button', { name: 'Duplicate to edit' }),
      );

      await waitFor(() => {
        expect(mocks.error).toHaveBeenCalledWith('Failed to duplicate project');
      });
      expect(mocks.push).not.toHaveBeenCalled();
      expect(screen.getByText('readOnly:true')).toBeVisible();
    });

    it('switches to read-only and explains the lock when a save conflicts', async () => {
      mocks.update.mockRejectedValue(
        Object.assign(new Error('Conflict'), { status: 409 }),
      );
      await renderLoadedEditor();

      fireEvent.click(screen.getByRole('button', { name: 'Portrait' }));
      expect(await screen.findByText('dirty:true')).toBeVisible();
      fireEvent.click(screen.getByRole('button', { name: 'Save' }));

      const banner = await screen.findByRole('status');
      expect(banner).toHaveTextContent('This project is read-only');
      expect(banner).toHaveTextContent('were not saved');
      expect(screen.getByText('readOnly:true')).toBeVisible();
      expect(screen.getByText('dirty:false')).toBeVisible();
      // Pending local edits are dropped: the server version is shown again.
      expect(
        screen.getByText(`format:${IngredientFormat.LANDSCAPE}`),
      ).toBeVisible();
      expect(mocks.error).not.toHaveBeenCalledWith('Failed to save project');
      expect(
        screen.getByRole('button', { name: 'Duplicate to edit' }),
      ).toBeVisible();

      fireEvent.click(screen.getByRole('button', { name: 'Save' }));
      fireEvent.click(screen.getByRole('button', { name: 'Render' }));
      expect(mocks.update).toHaveBeenCalledTimes(1);
      expect(mocks.renderProject).not.toHaveBeenCalled();
    });

    it('switches to read-only when an autosave conflicts', async () => {
      mocks.update.mockRejectedValue(
        Object.assign(new Error('Conflict'), { status: 409 }),
      );
      await renderLoadedEditor();
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });

      fireEvent.click(screen.getByRole('button', { name: 'Add Text Track' }));
      expect(screen.getByText('dirty:true')).toBeVisible();

      act(() => {
        vi.advanceTimersByTime(31_000);
      });
      vi.useRealTimers();

      expect(await screen.findByRole('status')).toHaveTextContent(
        'This project is read-only',
      );
      expect(screen.getByText('readOnly:true')).toBeVisible();
      expect(mocks.update).toHaveBeenCalledTimes(1);
    });

    it('keeps the generic error for non-conflict save failures', async () => {
      mocks.update.mockRejectedValue(
        Object.assign(new Error('Internal'), { status: 500 }),
      );
      await renderLoadedEditor();

      fireEvent.click(screen.getByRole('button', { name: 'Portrait' }));
      fireEvent.click(screen.getByRole('button', { name: 'Save' }));

      await waitFor(() => {
        expect(mocks.error).toHaveBeenCalledWith('Failed to save project');
      });
      expect(screen.queryByRole('status')).not.toBeInTheDocument();
      expect(screen.getByText('readOnly:false')).toBeVisible();
    });
  });

  describe('autosave, restore and undo', () => {
    const storageKey = `${EDITOR_SAVE_OUTBOX_STORAGE_PREFIX}:editor-123`;

    afterEach(() => {
      vi.useRealTimers();
    });

    it('saves an edit within two seconds without an explicit save', async () => {
      await renderLoadedEditor();
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });

      fireEvent.click(screen.getByRole('button', { name: 'Portrait' }));
      expect(mocks.update).not.toHaveBeenCalled();

      await act(async () => {
        await vi.advanceTimersByTimeAsync(EDITOR_SAVE_DEBOUNCE_MS);
      });
      vi.useRealTimers();

      expect(mocks.update).toHaveBeenCalledWith(
        'editor-123',
        expect.objectContaining({
          settings: expect.objectContaining({
            format: IngredientFormat.PORTRAIT,
          }),
        }),
        { isKeepalive: false },
      );
      expect(await screen.findByText('save:saved')).toBeVisible();
      expect(screen.getByText('dirty:false')).toBeVisible();
      // Autosave reports through the indicator, not a toast per save.
      expect(mocks.success).not.toHaveBeenCalled();
    });

    it('saves a continuous gesture before the gesture ends', async () => {
      await renderLoadedEditor();
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });

      for (let step = 0; step < 3; step += 1) {
        fireEvent.click(screen.getByRole('button', { name: 'Set Volume' }));
        await act(async () => {
          await vi.advanceTimersByTimeAsync(500);
        });
      }

      expect(EDITOR_SAVE_MAX_WAIT_MS).toBeLessThanOrEqual(1500);
      expect(mocks.update).toHaveBeenCalledTimes(1);
    });

    it('flushes the latest edit with keepalive when the page is hidden', async () => {
      await renderLoadedEditor();

      fireEvent.click(screen.getByRole('button', { name: 'Portrait' }));
      window.dispatchEvent(new Event('pagehide'));

      await waitFor(() => {
        expect(mocks.update).toHaveBeenCalledWith(
          'editor-123',
          expect.objectContaining({
            settings: expect.objectContaining({
              format: IngredientFormat.PORTRAIT,
            }),
          }),
          { isKeepalive: true },
        );
      });
    });

    it('asks before the tab closes only while an edit is unsaved', async () => {
      await renderLoadedEditor();

      const cleanClose = new Event('beforeunload', { cancelable: true });
      window.dispatchEvent(cleanClose);
      expect(cleanClose.defaultPrevented).toBe(false);

      mocks.update.mockReturnValue(new Promise(() => undefined));
      fireEvent.click(screen.getByRole('button', { name: 'Portrait' }));
      const dirtyClose = new Event('beforeunload', { cancelable: true });
      window.dispatchEvent(dirtyClose);

      expect(dirtyClose.defaultPrevented).toBe(true);
      // The unsent edit is kept on this device for the next load.
      expect(storage.data.get(storageKey)).toContain(IngredientFormat.PORTRAIT);
    });

    it('restores an edit the last page queued but never saw saved', async () => {
      const server = makeProject();
      storage.setItem(
        storageKey,
        JSON.stringify({
          baseKeys: [serializeEditorProjectContent(contentOf(server))],
          content: { ...contentOf(server), name: 'Launch Reel v2' },
          ownerId: 'user-1',
        }),
      );
      mocks.findById.mockResolvedValue(server);

      render(<EditorPageContent projectId="editor-123" />);

      expect(await screen.findByText('Launch Reel v2')).toBeVisible();
      await waitFor(
        () => {
          expect(mocks.update).toHaveBeenCalledWith(
            'editor-123',
            expect.objectContaining({ name: 'Launch Reel v2' }),
            { isKeepalive: false },
          );
        },
        { timeout: 3000 },
      );
    });

    it.each([
      ['the project changed elsewhere since', 'user-1', '{"older":true}'],
      ['it belongs to another user', 'user-2', null],
    ])('drops a queued edit when %s', async (_case, ownerId, baseKey) => {
      const server = makeProject();
      storage.setItem(
        storageKey,
        JSON.stringify({
          baseKeys: [
            baseKey ?? serializeEditorProjectContent(contentOf(server)),
          ],
          content: { ...contentOf(server), name: 'Stale edit' },
          ownerId,
        }),
      );
      mocks.findById.mockResolvedValue(server);

      render(<EditorPageContent projectId="editor-123" />);

      expect(await screen.findByText('Launch Reel')).toBeVisible();
      expect(screen.queryByText('Stale edit')).not.toBeInTheDocument();
      expect(screen.getByText('dirty:false')).toBeVisible();
    });

    it('undoes and redoes edits from the toolbar and keyboard, then saves the result', async () => {
      await renderLoadedEditor();
      expect(screen.getByText('canUndo:false')).toBeVisible();

      fireEvent.click(screen.getByRole('button', { name: 'Portrait' }));
      expect(
        screen.getByText(`format:${IngredientFormat.PORTRAIT}`),
      ).toBeVisible();

      fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
      expect(
        screen.getByText(`format:${IngredientFormat.LANDSCAPE}`),
      ).toBeVisible();
      expect(screen.getByText('canRedo:true')).toBeVisible();

      fireEvent.click(screen.getByRole('button', { name: 'Redo' }));
      expect(
        screen.getByText(`format:${IngredientFormat.PORTRAIT}`),
      ).toBeVisible();

      fireEvent.keyDown(window, { key: 'z', metaKey: true });
      expect(
        screen.getByText(`format:${IngredientFormat.LANDSCAPE}`),
      ).toBeVisible();

      fireEvent.keyDown(window, { key: 'Z', metaKey: true, shiftKey: true });
      expect(
        screen.getByText(`format:${IngredientFormat.PORTRAIT}`),
      ).toBeVisible();

      fireEvent.keyDown(window, { ctrlKey: true, key: 'z' });
      fireEvent.keyDown(window, { ctrlKey: true, key: 'y' });
      expect(
        screen.getByText(`format:${IngredientFormat.PORTRAIT}`),
      ).toBeVisible();

      await waitFor(
        () => {
          expect(mocks.update).toHaveBeenLastCalledWith(
            'editor-123',
            expect.objectContaining({
              settings: expect.objectContaining({
                format: IngredientFormat.PORTRAIT,
              }),
            }),
            { isKeepalive: false },
          );
        },
        { timeout: 3000 },
      );
    });

    it('collapses one continuous gesture into a single undo step', async () => {
      await renderLoadedEditor();

      fireEvent.click(screen.getByRole('button', { name: 'Move Clip' }));
      fireEvent.click(screen.getByRole('button', { name: 'Move Clip' }));
      fireEvent.click(screen.getByRole('button', { name: 'Move Clip' }));
      fireEvent.click(screen.getByRole('button', { name: 'Undo' }));

      expect(screen.getByText('canUndo:false')).toBeVisible();
      expect(screen.getByText('canRedo:true')).toBeVisible();
    });
  });

  it('shows the load failure state', async () => {
    mocks.findById.mockRejectedValue(new Error('network down'));
    render(<EditorPageContent projectId="broken-project" />);

    await waitFor(() => {
      expect(mocks.error).toHaveBeenCalledWith(
        'Failed to load project',
        expect.any(Error),
      );
      expect(mocks.error).toHaveBeenCalledWith('Failed to load project');
    });
  });
});
