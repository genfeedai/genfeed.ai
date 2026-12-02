import '@testing-library/jest-dom/vitest';
import { EditorTrackType } from '@genfeedai/contracts';
import type { IEditorTrack } from '@genfeedai/contracts/interfaces';
import { fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import EditorTimeline from './EditorTimeline';

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import(
    '../../../../../../tests/next-intl.stub'
  );

  return { useTranslations: translateFromCatalog };
});

vi.mock('@ui/primitives/button', () => ({
  Button: ({
    ariaLabel,
    children,
    onClick,
    onMouseDown,
    tooltip,
  }: {
    ariaLabel?: string;
    children?: ReactNode;
    onClick?: (event: React.MouseEvent<HTMLButtonElement>) => void;
    onMouseDown?: (event: React.MouseEvent<HTMLButtonElement>) => void;
    tooltip?: string;
  }) => (
    <button
      aria-label={ariaLabel ?? tooltip}
      type="button"
      onClick={onClick}
      onMouseDown={onMouseDown}
    >
      {children}
    </button>
  ),
}));

const tracks: IEditorTrack[] = [
  {
    clips: [
      {
        durationFrames: 90,
        effects: [],
        id: 'video-clip',
        ingredientId: 'video-1',
        ingredientUrl: 'https://example.test/video.mp4',
        sourceEndFrame: 90,
        sourceStartFrame: 0,
        startFrame: 30,
        textOverlay: {
          color: '#ffffff',
          fontSize: 32,
          position: { x: 50, y: 50 },
          text: 'Intro clip',
        },
        thumbnailUrl: 'https://example.test/thumb.jpg',
      },
    ],
    id: 'video-track',
    isLocked: false,
    isMuted: false,
    name: 'Main video',
    type: EditorTrackType.VIDEO,
    volume: 100,
  },
  {
    clips: [
      {
        durationFrames: 45,
        effects: [],
        id: 'audio-clip',
        ingredientId: 'audio-1',
        ingredientUrl: 'https://example.test/audio.mp3',
        sourceEndFrame: 45,
        sourceStartFrame: 0,
        startFrame: 10,
      },
    ],
    id: 'audio-track',
    isLocked: true,
    isMuted: true,
    name: 'Music bed',
    type: EditorTrackType.AUDIO,
    volume: 100,
  },
];

function renderTimeline(overrides = {}) {
  const props = {
    currentFrame: 60,
    fps: 30,
    onClipMove: vi.fn(),
    onClipResize: vi.fn(),
    onClipSelect: vi.fn(),
    onSeek: vi.fn(),
    onTrackUpdate: vi.fn(),
    selectedClipId: 'video-clip',
    totalFrames: 300,
    tracks,
    zoom: 2,
    ...overrides,
  };

  return {
    props,
    ...render(<EditorTimeline {...props} />),
  };
}

describe('EditorTimeline', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
      bottom: 100,
      height: 100,
      left: 0,
      right: 800,
      toJSON: () => ({}),
      top: 0,
      width: 800,
      x: 0,
      y: 0,
    });
  });

  it('renders empty timelines and seeks from the ruler/playhead', () => {
    const { props } = renderTimeline({ currentFrame: 0, tracks: [] });

    expect(
      screen.getByText('No tracks. Add a video or audio track to get started.'),
    ).toBeInTheDocument();
    expect(screen.getAllByText('00:00:00').length).toBeGreaterThan(0);

    fireEvent.click(
      screen.getByRole('button', {
        name: 'Timeline ruler - click to seek',
      }),
      { clientX: 252 },
    );
    expect(props.onSeek).toHaveBeenCalledWith(30);

    fireEvent.mouseDown(
      screen.getByRole('button', { name: 'Timeline playhead' }),
    );
    fireEvent.mouseMove(document, { clientX: 792 });
    expect(props.onSeek).toHaveBeenCalledWith(300);
    fireEvent.mouseUp(document);
  });

  it('renders tracks and handles clip selection, movement, and resizing', () => {
    const { props } = renderTimeline();

    expect(screen.getByText('Main video')).toBeInTheDocument();
    expect(screen.getByText('Music bed')).toBeInTheDocument();
    expect(screen.getByText('Video')).toBeInTheDocument();
    expect(screen.getByText('Audio')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Mute' })).toHaveTextContent(
      'Mute',
    );
    expect(screen.getByRole('button', { name: 'Unmute' })).toHaveTextContent(
      'Muted',
    );
    expect(screen.getByRole('button', { name: 'Unlock' })).toHaveTextContent(
      'Locked',
    );
    expect(screen.getByText('Intro clip')).toBeInTheDocument();

    const [videoClip, audioClip] = screen.getAllByRole('button', {
      name: 'Timeline clip',
    });

    fireEvent.mouseDown(videoClip, { clientX: 100 });
    expect(props.onClipSelect).toHaveBeenCalledWith(
      'video-track',
      'video-clip',
    );
    fireEvent.mouseMove(document, { clientX: 120 });
    expect(props.onClipMove).toHaveBeenCalledWith(
      'video-track',
      'video-clip',
      40,
    );
    fireEvent.mouseUp(document);

    fireEvent.mouseDown(
      screen.getByRole('button', { name: 'Resize clip start' }),
      { clientX: 100 },
    );
    fireEvent.mouseMove(document, { clientX: 120 });
    expect(props.onClipResize).toHaveBeenCalledWith(
      'video-track',
      'video-clip',
      80,
      true,
    );
    fireEvent.mouseUp(document);

    fireEvent.mouseDown(
      screen.getByRole('button', { name: 'Resize clip end' }),
      {
        clientX: 100,
      },
    );
    fireEvent.mouseMove(document, { clientX: 130 });
    expect(props.onClipResize).toHaveBeenCalledWith(
      'video-track',
      'video-clip',
      105,
      false,
    );
    fireEvent.mouseUp(document);

    fireEvent.mouseDown(audioClip, { clientX: 100 });
    expect(props.onClipSelect).not.toHaveBeenCalledWith(
      'audio-track',
      'audio-clip',
    );
  });

  it('locks every clip in a read-only project but keeps seeking', () => {
    const { props } = renderTimeline({ isReadOnly: true });

    expect(
      screen.queryByRole('button', { name: 'Resize clip start' }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Resize clip end' }),
    ).not.toBeInTheDocument();

    const [videoClip] = screen.getAllByRole('button', {
      name: 'Timeline clip',
    });
    fireEvent.mouseDown(videoClip, { clientX: 100 });
    fireEvent.mouseMove(document, { clientX: 120 });
    fireEvent.mouseUp(document);
    expect(props.onClipMove).not.toHaveBeenCalled();

    fireEvent.click(
      screen.getByRole('button', {
        name: 'Timeline ruler - click to seek',
      }),
      { clientX: 252 },
    );
    expect(props.onSeek).toHaveBeenCalledWith(30);
  });
});
