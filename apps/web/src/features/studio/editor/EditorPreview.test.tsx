import '@testing-library/jest-dom/vitest';
import { EditorEffectType, EditorTrackType } from '@genfeedai/contracts';
import { act, render, screen } from '@testing-library/react';
import { createRef, type ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import EditorPreview, {
  type EditorPreviewRef,
  EditorStill,
} from './EditorPreview';

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@/../tests/next-intl.stub');

  return { useTranslations: translateFromCatalog };
});

const playerControls = {
  addEventListener: vi.fn(),
  getCurrentFrame: vi.fn(() => 42),
  pause: vi.fn(),
  play: vi.fn(),
  removeEventListener: vi.fn(),
  seekTo: vi.fn(),
  toggle: vi.fn(),
};

const listeners = new Map<string, () => void>();

vi.mock('remotion', () => ({
  AbsoluteFill: ({
    children,
    className,
    style,
  }: {
    children?: ReactNode;
    className?: string;
    style?: React.CSSProperties;
  }) => (
    <div className={className} data-testid="absolute-fill" style={style}>
      {children}
    </div>
  ),
  Audio: (props: {
    src: string;
    trimAfter?: number;
    trimBefore?: number;
    volume?: number;
  }) => <div data-testid="audio" data-props={JSON.stringify(props)} />,
  OffthreadVideo: (props: {
    src: string;
    style?: React.CSSProperties;
    trimAfter?: number;
    trimBefore?: number;
    volume?: number;
  }) => <div data-testid="video" data-props={JSON.stringify(props)} />,
  Sequence: ({
    children,
    durationInFrames,
    from,
  }: {
    children?: ReactNode;
    durationInFrames: number;
    from: number;
  }) => (
    <div
      data-testid="sequence"
      data-duration={durationInFrames}
      data-from={from}
    >
      {children}
    </div>
  ),
  useCurrentFrame: vi.fn(() => 45),
  useVideoConfig: vi.fn(() => ({ fps: 30, height: 1080, width: 1920 })),
}));

vi.mock('@remotion/player', async () => {
  const React = await import('react');

  const MockPlayer = React.forwardRef(
    (
      {
        component: Component,
        inputProps,
        ...props
      }: {
        component: React.ComponentType<{
          backgroundColor: string;
          tracks: unknown[];
        }>;
        inputProps: { backgroundColor: string; tracks: unknown[] };
      },
      ref,
    ) => {
      React.useImperativeHandle(ref, () => playerControls);

      return (
        <div data-testid="mock-player" data-props={JSON.stringify(props)}>
          <Component {...inputProps} />
        </div>
      );
    },
  );

  const MockThumbnail = ({
    component: Component,
    frameToDisplay,
    inputProps,
  }: {
    component: React.ComponentType<{
      backgroundColor: string;
      tracks: unknown[];
    }>;
    frameToDisplay: number;
    inputProps: { backgroundColor: string; tracks: unknown[] };
  }) => (
    <div data-frame={frameToDisplay} data-testid="mock-still">
      <Component {...inputProps} />
    </div>
  );

  return { Player: MockPlayer, Thumbnail: MockThumbnail };
});

describe('EditorPreview', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    listeners.clear();
    playerControls.getCurrentFrame.mockReturnValue(42);
    playerControls.addEventListener.mockImplementation(
      (event: string, listener: () => void) => {
        listeners.set(event, listener);
      },
    );
    playerControls.removeEventListener.mockImplementation(
      (event: string, listener: () => void) => {
        if (listeners.get(event) === listener) {
          listeners.delete(event);
        }
      },
    );
  });

  it('renders the empty editor preview and wires player props', () => {
    render(
      <EditorPreview
        tracks={[]}
        width={1920}
        height={1080}
        fps={30}
        totalFrames={0}
      />,
    );

    expect(
      screen.getByText('Add a video track to start editing'),
    ).toBeVisible();
    expect(screen.getByTestId('mock-player')).toHaveAttribute(
      'data-props',
      expect.stringContaining('"durationInFrames":1'),
    );
    expect(screen.getByTestId('mock-player')).toHaveAttribute(
      'data-props',
      expect.stringContaining('"compositionWidth":1920'),
    );
  });

  it('lights the spoken word of a caption', () => {
    render(
      <EditorPreview
        tracks={[
          {
            clips: [
              {
                durationFrames: 60,
                effects: [],
                id: 'caption',
                ingredientId: '',
                ingredientUrl: '',
                sourceEndFrame: 60,
                sourceStartFrame: 0,
                startFrame: 0,
                textOverlay: {
                  color: '#111111',
                  fontSize: 64,
                  highlightColor: 'rgb(124, 58, 237)',
                  layout: 'caption',
                  position: { x: 50, y: 83 },
                  text: 'People care',
                  wordStartFrames: [0, 40],
                },
              },
            ],
            id: 'captions',
            isLocked: false,
            isMuted: false,
            name: 'Captions',
            type: EditorTrackType.TEXT,
            volume: 100,
          },
        ]}
        width={1080}
        height={1920}
        fps={30}
        totalFrames={60}
      />,
    );

    expect(screen.getByText('care')).toHaveStyle({
      color: 'rgb(124, 58, 237)',
    });
  });

  it('renders video, text, and audio tracks with filters and volumes', () => {
    render(
      <EditorPreview
        tracks={[
          {
            clips: [
              {
                durationFrames: 90,
                effects: [
                  { intensity: 50, type: EditorEffectType.BLUR },
                  { intensity: 75, type: EditorEffectType.BRIGHTNESS },
                  { intensity: 60, type: EditorEffectType.CONTRAST },
                  { intensity: 25, type: EditorEffectType.SATURATION },
                  { intensity: 40, type: EditorEffectType.GRAYSCALE },
                  { intensity: 30, type: EditorEffectType.SEPIA },
                  { intensity: 100, type: EditorEffectType.NONE },
                ],
                id: 'video-clip',
                ingredientId: 'ingredient-1',
                ingredientUrl: 'https://example.test/video.mp4',
                sourceEndFrame: 120,
                sourceStartFrame: 15,
                startFrame: 10,
                volume: 80,
              },
            ],
            id: 'video-track',
            isLocked: false,
            isMuted: false,
            name: 'Video',
            type: EditorTrackType.VIDEO,
            volume: 50,
          },
          {
            clips: [
              {
                durationFrames: 60,
                effects: [],
                id: 'text-clip',
                ingredientId: 'ingredient-2',
                ingredientUrl: '',
                sourceEndFrame: 60,
                sourceStartFrame: 0,
                startFrame: 20,
                textOverlay: {
                  backgroundColor: 'rgba(0,0,0,0.4)',
                  color: '#fff',
                  fontFamily: 'Inter',
                  fontSize: 42,
                  fontWeight: 800,
                  position: { x: 30, y: 40 },
                  text: 'Launch story',
                },
              },
              {
                durationFrames: 30,
                effects: [],
                id: 'text-without-overlay',
                ingredientId: 'ingredient-3',
                ingredientUrl: '',
                sourceEndFrame: 30,
                sourceStartFrame: 0,
                startFrame: 70,
              },
            ],
            id: 'text-track',
            isLocked: false,
            isMuted: false,
            name: 'Text',
            type: EditorTrackType.TEXT,
            volume: 100,
          },
          {
            clips: [
              {
                durationFrames: 120,
                effects: [],
                id: 'audio-clip',
                ingredientId: 'ingredient-4',
                ingredientUrl: 'https://example.test/audio.mp3',
                sourceEndFrame: 150,
                sourceStartFrame: 30,
                startFrame: 0,
                volume: 50,
              },
            ],
            id: 'audio-track',
            isLocked: false,
            isMuted: false,
            name: 'Audio',
            type: EditorTrackType.AUDIO,
            volume: 60,
          },
          {
            clips: [
              {
                durationFrames: 30,
                effects: [],
                id: 'muted-video',
                ingredientId: 'ingredient-5',
                ingredientUrl: 'https://example.test/muted.mp4',
                sourceEndFrame: 30,
                sourceStartFrame: 0,
                startFrame: 0,
              },
            ],
            id: 'muted-track',
            isLocked: false,
            isMuted: true,
            name: 'Muted',
            type: EditorTrackType.VIDEO,
            volume: 100,
          },
        ]}
        backgroundColor="#123456"
        width={1080}
        height={1920}
        fps={24}
        totalFrames={240}
      />,
    );

    expect(screen.getByText('Launch story')).toHaveStyle({
      color: '#fff',
      fontFamily: 'Inter',
      fontSize: '42px',
      left: '30%',
      top: '40%',
    });

    const videos = screen.getAllByTestId('video');
    expect(videos).toHaveLength(1);
    const videoProps = JSON.parse(videos[0].getAttribute('data-props') ?? '{}');
    expect(videoProps).toMatchObject({
      src: 'https://example.test/video.mp4',
      trimAfter: 120,
      trimBefore: 15,
      volume: 0.4,
    });
    expect(screen.getAllByTestId('absolute-fill')[0]).toHaveStyle({
      backgroundColor: '#123456',
    });

    const filteredFill = screen
      .getAllByTestId('absolute-fill')
      .find((element) => element.style.filter.includes('blur'));
    expect(filteredFill).toHaveStyle({
      filter:
        'blur(10px) brightness(150%) contrast(120%) saturate(50%) grayscale(40%) sepia(30%)',
    });

    const audioProps = JSON.parse(
      screen.getByTestId('audio').getAttribute('data-props') ?? '{}',
    );
    expect(audioProps).toMatchObject({
      src: 'https://example.test/audio.mp3',
      trimAfter: 150,
      trimBefore: 30,
      volume: 0.3,
    });
  });

  it('draws a still of the asked frame from the same timeline', () => {
    render(
      <EditorStill
        fps={30}
        frame={12}
        height={1920}
        totalFrames={60}
        tracks={[
          {
            clips: [
              {
                durationFrames: 60,
                effects: [],
                id: 'title',
                ingredientId: '',
                ingredientUrl: '',
                sourceEndFrame: 60,
                sourceStartFrame: 0,
                startFrame: 0,
                textOverlay: {
                  color: '#111111',
                  fontSize: 64,
                  position: { x: 50, y: 50 },
                  text: 'On the tile',
                },
              },
            ],
            id: 'hook',
            isLocked: false,
            isMuted: false,
            name: 'Hook',
            type: EditorTrackType.TEXT,
            volume: 100,
          },
        ]}
        width={1080}
      />,
    );

    expect(screen.getByTestId('mock-still')).toHaveAttribute(
      'data-frame',
      '12',
    );
    expect(screen.getByText('On the tile')).toBeInTheDocument();
  });

  it('exposes player controls and forwards player events', () => {
    const ref = createRef<EditorPreviewRef>();
    const onFrameChange = vi.fn();
    const onPlayingChange = vi.fn();

    const { unmount } = render(
      <EditorPreview
        ref={ref}
        tracks={[]}
        width={1920}
        height={1080}
        fps={30}
        totalFrames={300}
        onFrameChange={onFrameChange}
        onPlayingChange={onPlayingChange}
      />,
    );

    expect(playerControls.addEventListener).toHaveBeenCalledWith(
      'frameupdate',
      expect.any(Function),
    );
    expect(playerControls.addEventListener).toHaveBeenCalledWith(
      'play',
      expect.any(Function),
    );
    expect(playerControls.addEventListener).toHaveBeenCalledWith(
      'pause',
      expect.any(Function),
    );

    act(() => {
      listeners.get('frameupdate')?.();
      listeners.get('play')?.();
      listeners.get('pause')?.();
    });

    expect(onFrameChange).toHaveBeenCalledWith(42);
    expect(onPlayingChange).toHaveBeenNthCalledWith(1, true);
    expect(onPlayingChange).toHaveBeenNthCalledWith(2, false);

    ref.current?.play();
    ref.current?.pause();
    ref.current?.toggle();
    ref.current?.seekToFrame(120);
    expect(ref.current?.getCurrentFrame()).toBe(42);

    expect(playerControls.play).toHaveBeenCalledTimes(1);
    expect(playerControls.pause).toHaveBeenCalledTimes(1);
    expect(playerControls.toggle).toHaveBeenCalledTimes(1);
    expect(playerControls.seekTo).toHaveBeenCalledWith(120);

    expect(listeners.size).toBe(3);

    unmount();
    expect(listeners.size).toBe(0);
    expect(playerControls.removeEventListener).toHaveBeenCalledWith(
      'frameupdate',
      expect.any(Function),
    );
  });
});
