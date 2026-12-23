import { EnvironmentService } from '@genfeedai/services/core/environment.service';
import { act, fireEvent, render, screen } from '@testing-library/react';
import VideoPlayer from '@ui/display/video-player/VideoPlayer';
import { createRef } from 'react';
import { renderToString } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

afterEach(() => {
  Object.defineProperty(document, 'fullscreenElement', {
    configurable: true,
    value: null,
  });
  vi.restoreAllMocks();
});

describe('VideoPlayer', () => {
  it('delegates rejected playback to the consumer without a Next image overlay', async () => {
    const error = new Error('Playback unavailable');
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockRejectedValue(error);
    const onPlaybackError = vi.fn();
    render(
      <VideoPlayer
        src="https://cdn.test/video.mp4"
        onPlaybackError={onPlaybackError}
        mediaProps={{ poster: 'https://cdn.test/poster.jpg' }}
      />,
    );
    await act(async () =>
      fireEvent.click(screen.getByRole('button', { name: 'Play video' })),
    );
    expect(onPlaybackError).toHaveBeenCalledWith(error);
    expect(screen.queryByAltText('Video unavailable')).not.toBeInTheDocument();
    expect(screen.getByLabelText('Video player')).toHaveClass('opacity-100');
  });

  it('ignores a play promise interrupted by pause', async () => {
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockRejectedValue(
      new DOMException('Interrupted', 'AbortError'),
    );
    const onPlaybackError = vi.fn();
    render(
      <VideoPlayer
        src="https://cdn.test/video.mp4"
        onPlaybackError={onPlaybackError}
      />,
    );
    await act(async () =>
      fireEvent.click(screen.getByRole('button', { name: 'Play video' })),
    );
    expect(onPlaybackError).not.toHaveBeenCalled();
    expect(screen.queryByAltText('Video unavailable')).not.toBeInTheDocument();
  });

  it('shows a native poster before metadata without a Next image request or loading cover', () => {
    render(
      <VideoPlayer
        src="https://cdn.test/video.mp4"
        mediaProps={{
          poster: 'https://cdn.test/poster.jpg',
          preload: 'metadata',
        }}
      />,
    );
    const video = screen.getByLabelText('Video player');
    expect(video).toHaveAttribute('poster', 'https://cdn.test/poster.jpg');
    expect(video).toHaveClass('opacity-100');
    expect(screen.queryByAltText('Video thumbnail')).not.toBeInTheDocument();
    expect(
      video.parentElement?.querySelector('.pointer-events-none'),
    ).toBeNull();
  });

  it('treats the generic placeholder poster as no poster and shows the video', () => {
    render(
      <VideoPlayer
        src="https://cdn.test/video"
        thumbnail={`${EnvironmentService.assetsEndpoint}/placeholders/portrait.jpg`}
      />,
    );
    const video = screen.getByLabelText('Video player');
    expect(screen.queryByAltText('Video thumbnail')).not.toBeInTheDocument();
    fireEvent.loadedMetadata(video);
    expect(video).toHaveClass('opacity-100');
  });

  it('keeps the thumbnail visible without a spinner flash on preload=none and pauses inactive slides', () => {
    const pause = vi
      .spyOn(HTMLMediaElement.prototype, 'pause')
      .mockImplementation(() => undefined);
    const props = {
      src: 'https://cdn.test/video.mp4',
      thumbnail: 'https://cdn.test/poster.jpg',
      mediaProps: { preload: 'none' as const },
    };
    const { rerender } = render(<VideoPlayer {...props} />);
    expect(screen.getByAltText('Video thumbnail')).toBeInTheDocument();
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    rerender(<VideoPlayer {...props} isActive={false} />);
    expect(pause).toHaveBeenCalledOnce();
    fireEvent.loadedData(screen.getByLabelText('Video player'));
    expect(screen.queryByAltText('Video thumbnail')).not.toBeInTheDocument();
  });

  it('uses shared transport controls and forwards playback events and refs', async () => {
    const play = vi
      .spyOn(HTMLMediaElement.prototype, 'play')
      .mockResolvedValue();
    const pause = vi
      .spyOn(HTMLMediaElement.prototype, 'pause')
      .mockImplementation(() => undefined);
    const onPlay = vi.fn();
    const onEnded = vi.fn();
    const onClick = vi.fn();
    const videoRef = createRef<HTMLVideoElement>();
    render(
      <VideoPlayer
        src="https://cdn.test/video.mp4"
        videoRef={videoRef}
        mediaProps={{ onPlay, onEnded, onClick }}
      />,
    );
    const video = screen.getByLabelText('Video player');
    expect(videoRef.current).toBe(video);
    expect(video).not.toHaveAttribute('controls');
    fireEvent.click(screen.getByRole('button', { name: 'Play video' }));
    expect(play).toHaveBeenCalledOnce();
    expect(onClick).not.toHaveBeenCalled();
    Object.defineProperty(video, 'paused', {
      configurable: true,
      value: false,
    });
    fireEvent.play(video);
    expect(onPlay).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole('button', { name: 'Pause video' }));
    expect(pause).toHaveBeenCalledOnce();
    fireEvent.ended(video);
    expect(onEnded).toHaveBeenCalledOnce();
    expect(
      screen.getByRole('button', { name: 'Play video' }),
    ).toBeInTheDocument();
  });

  it('toggles playback when clicking the video surface if no custom onClick is provided', () => {
    const play = vi
      .spyOn(HTMLMediaElement.prototype, 'play')
      .mockResolvedValue();
    const pause = vi
      .spyOn(HTMLMediaElement.prototype, 'pause')
      .mockImplementation(() => undefined);
    render(<VideoPlayer src="https://cdn.test/video.mp4" />);
    const video = screen.getByLabelText('Video player');

    fireEvent.click(video);
    expect(play).toHaveBeenCalledOnce();

    Object.defineProperty(video, 'paused', {
      configurable: true,
      value: false,
    });
    fireEvent.play(video);
    fireEvent.click(video);
    expect(pause).toHaveBeenCalledOnce();
  });

  it('supports keyboard shortcuts on the player without conflicting with control buttons', () => {
    const play = vi
      .spyOn(HTMLMediaElement.prototype, 'play')
      .mockResolvedValue();
    render(<VideoPlayer src="https://cdn.test/video.mp4" />);
    const video = screen.getByLabelText('Video player') as HTMLVideoElement;
    Object.defineProperty(video, 'duration', { configurable: true, value: 60 });
    fireEvent.loadedMetadata(video);

    fireEvent.keyDown(video, { key: 'k' });
    expect(play).toHaveBeenCalledTimes(1);

    fireEvent.keyDown(video, { key: 'm' });
    expect(video.muted).toBe(true);
    expect(
      screen.getByRole('button', { name: 'Unmute video' }),
    ).toHaveAttribute('aria-pressed', 'true');

    fireEvent.keyDown(video, { key: 'ArrowRight' });
    expect(video.currentTime).toBe(5);
    expect(screen.getByText('0:05 / 1:00')).toBeInTheDocument();

    fireEvent.keyDown(video, { key: 'ArrowLeft' });
    expect(video.currentTime).toBe(0);
    expect(screen.getByText('0:00 / 1:00')).toBeInTheDocument();

    // Pressing Space on the Mute button should not trigger the container play shortcut.
    const muteButton = screen.getByRole('button', { name: 'Unmute video' });
    fireEvent.keyDown(muteButton, { key: ' ' });
    expect(play).toHaveBeenCalledTimes(1);
  });

  it('keeps a WebM source and MP4 fallback inside one player', () => {
    render(<VideoPlayer src="clip.mp4" webmSrc="clip.webm" />);
    const video = screen.getByLabelText('Video player');
    expect(video).not.toHaveAttribute('src');
    expect(
      Array.from(video.querySelectorAll('source'), (source) =>
        source.getAttribute('src'),
      ),
    ).toEqual(['clip.webm', 'clip.mp4']);
  });

  it('keeps the same focused playback button in the controls through play, pause and end', () => {
    render(<VideoPlayer src="https://cdn.test/video.mp4" />);
    const video = screen.getByLabelText('Video player');
    const footer = screen.getByRole('group', { name: 'Video controls' });
    const toggle = screen.getByRole('button', { name: 'Play video' });
    expect(footer).toContainElement(toggle);
    toggle.focus();

    fireEvent.play(video);
    expect(screen.getByRole('button', { name: 'Pause video' })).toBe(toggle);
    expect(toggle).toHaveFocus();
    fireEvent.pause(video);
    expect(screen.getByRole('button', { name: 'Play video' })).toBe(toggle);
    fireEvent.play(video);
    fireEvent.ended(video);
    expect(screen.getByRole('button', { name: 'Play video' })).toBe(toggle);
    expect(toggle).toHaveFocus();
  });

  it('clips the video and its controls together to the frame radius', () => {
    const { container } = render(
      <VideoPlayer src="https://cdn.test/video.mp4" />,
    );
    const footer = screen.getByRole('group', { name: 'Video controls' });

    expect(container.firstChild).toHaveClass(
      'isolate',
      'overflow-hidden',
      'rounded-[inherit]',
    );
    // A blurred backdrop on the bar leaked a corner of the picture past the
    // rounded edge.
    expect(footer).not.toHaveClass('backdrop-blur-sm');
  });

  it('shows elapsed and total time as m:ss / m:ss like the audio player', () => {
    render(<VideoPlayer src="https://cdn.test/video.mp4" />);
    const video = screen.getByLabelText('Video player') as HTMLVideoElement;
    Object.defineProperty(video, 'duration', { configurable: true, value: 75 });
    fireEvent.loadedMetadata(video);
    video.currentTime = 5;
    fireEvent.timeUpdate(video);

    expect(screen.getByText('0:05 / 1:15')).toBeInTheDocument();
  });

  it('updates seek slider immediately while paused, tracks fullscreen state, and supports webkit fullscreen fallback', () => {
    render(<VideoPlayer src="https://cdn.test/video.mp4" />);
    const video = screen.getByLabelText('Video player') as HTMLVideoElement;
    const container = video.parentElement as HTMLDivElement;
    Object.defineProperty(video, 'duration', { configurable: true, value: 60 });
    fireEvent.loadedMetadata(video);

    const slider = screen.getByRole('slider', { name: 'Seek video' });
    expect(slider).toHaveAttribute('max', '60');
    fireEvent.keyDown(slider, { key: 'ArrowRight' });
    expect(video.currentTime).toBeGreaterThan(0);

    fireEvent.click(screen.getByRole('button', { name: 'Mute video' }));
    expect(video.muted).toBe(true);
    expect(
      screen.getByRole('button', { name: 'Unmute video' }),
    ).toHaveAttribute('aria-pressed', 'true');

    const requestFullscreen = vi.fn().mockResolvedValue(undefined);
    const exitFullscreen = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(container, 'requestFullscreen', {
      configurable: true,
      value: requestFullscreen,
    });
    Object.defineProperty(document, 'exitFullscreen', {
      configurable: true,
      value: exitFullscreen,
    });

    const enterBtn = screen.getByRole('button', { name: 'Enter fullscreen' });
    expect(enterBtn).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(enterBtn);
    expect(requestFullscreen).toHaveBeenCalledOnce();

    Object.defineProperty(document, 'fullscreenElement', {
      configurable: true,
      value: container,
    });
    act(() => {
      document.dispatchEvent(new Event('fullscreenchange'));
    });

    const exitBtn = screen.getByRole('button', { name: 'Exit fullscreen' });
    expect(exitBtn).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(exitBtn);
    expect(exitFullscreen).toHaveBeenCalledOnce();
  });

  it('does not pass a placeholder image as video src and disables controls when src is empty', () => {
    render(<VideoPlayer src="" className="h-20 w-full" />);
    const video = screen.getByLabelText('Video player');
    expect(video).not.toHaveAttribute('src');
    expect(video.parentElement).toHaveClass('relative', 'h-20', 'w-full');
    expect(screen.getByRole('button', { name: 'Play video' })).toBeDisabled();
    expect(screen.queryByAltText('Video unavailable')).not.toBeInTheDocument();
  });

  it('hides transport controls when the video fails to load', () => {
    render(<VideoPlayer src="https://cdn.test/broken.mp4" />);
    fireEvent.error(screen.getByLabelText('Video player'));
    expect(screen.getByAltText('Video unavailable')).toBeInTheDocument();
    expect(
      screen.queryByRole('group', { name: 'Video controls' }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Play video' }),
    ).not.toBeInTheDocument();
  });

  describe('events fired before hydration', () => {
    /** Server markup in the page, with the media already in `state`, then hydrated. */
    function hydrateWith(
      element: React.ReactElement,
      state: { error?: object; readyState?: number },
    ) {
      const container = document.createElement('div');
      document.body.append(container);
      container.innerHTML = renderToString(element);
      const video = container.querySelector('video');
      Object.defineProperty(video, 'error', { value: state.error ?? null });
      Object.defineProperty(video, 'readyState', {
        value: state.readyState ?? 0,
      });
      render(element, { container, hydrate: true });
    }

    it('shows the error state when the video had already failed', () => {
      hydrateWith(<VideoPlayer src="https://cdn.test/expired.mp4" />, {
        error: { code: 4 },
      });

      expect(screen.getByAltText('Video unavailable')).toBeInTheDocument();
      expect(screen.queryByRole('status')).not.toBeInTheDocument();
      expect(
        screen.queryByRole('group', { name: 'Video controls' }),
      ).not.toBeInTheDocument();
    });

    it('uncovers a video that was already ready, thumbnail or not', () => {
      hydrateWith(
        <VideoPlayer ariaLabel="Plain" src="https://cdn.test/a.mp4" />,
        { readyState: 4 },
      );
      hydrateWith(
        <VideoPlayer
          ariaLabel="Covered"
          src="https://cdn.test/b.mp4"
          thumbnail="https://cdn.test/b.jpg"
        />,
        { readyState: 4 },
      );

      expect(screen.getByLabelText('Plain')).toHaveClass('opacity-100');
      expect(screen.getByLabelText('Covered')).toHaveClass('opacity-100');
      expect(screen.queryByAltText('Video thumbnail')).not.toBeInTheDocument();
    });

    it('keeps the thumbnail while only the metadata is there', () => {
      hydrateWith(
        <VideoPlayer
          src="https://cdn.test/b.mp4"
          thumbnail="https://cdn.test/b.jpg"
        />,
        { readyState: 1 },
      );

      expect(screen.getByAltText('Video thumbnail')).toBeInTheDocument();
    });
  });

  describe('total duration when metadata is already loaded (#7682)', () => {
    function stubLoadedMedia(duration: number, readyState = 4) {
      vi.spyOn(HTMLMediaElement.prototype, 'duration', 'get').mockReturnValue(
        duration,
      );
      vi.spyOn(HTMLMediaElement.prototype, 'readyState', 'get').mockReturnValue(
        readyState,
      );
    }

    it('shows the real total and enables seeking when loadedmetadata fired before mount settled', () => {
      stubLoadedMedia(10.125);
      render(<VideoPlayer src="https://cdn.test/done.mp4" />);

      const slider = screen.getByRole('slider', { name: 'Seek video' });
      // The last stop snaps to the 0.1 step.
      expect(slider).toHaveAttribute('max', '10.1');
      expect(slider).not.toBeDisabled();
      expect(screen.getByText(/\/ 0:10/)).toBeInTheDocument();
    });

    it('re-syncs when the source changes on an already loaded element', () => {
      stubLoadedMedia(10.125);
      const { rerender } = render(<VideoPlayer src="https://cdn.test/a.mp4" />);
      rerender(<VideoPlayer src="https://cdn.test/a.mp4?grant=2" />);

      expect(
        screen.getByRole('slider', { name: 'Seek video' }),
      ).toHaveAttribute('max', '10.1');
    });

    it('keeps the total once playback has ended', () => {
      stubLoadedMedia(10.125);
      render(<VideoPlayer src="https://cdn.test/done.mp4" />);
      const video = screen.getByLabelText('Video player') as HTMLVideoElement;
      video.currentTime = 10.125;
      fireEvent.timeUpdate(video);
      fireEvent.ended(video);

      expect(screen.getByText(/0:10 \/ 0:10/)).toBeInTheDocument();
    });

    it('shows no total while the media length is still unknown', () => {
      stubLoadedMedia(Number.POSITIVE_INFINITY);
      render(<VideoPlayer src="https://cdn.test/stream.webm" />);

      expect(
        screen.getByRole('slider', { name: 'Seek video' }),
      ).toHaveAttribute('max', '1');
      expect(screen.getByText(/\/ 0:00/)).toBeInTheDocument();
    });
  });

  it('keeps silent previews control-free and resets failed state when the source changes', () => {
    const onError = vi.fn();
    const { rerender } = render(
      <VideoPlayer
        src="https://cdn.test/broken.mp4"
        mediaProps={{ controls: false, onError }}
      />,
    );
    fireEvent.error(screen.getByLabelText('Video player'));
    expect(onError).toHaveBeenCalledOnce();
    expect(
      screen.queryByRole('group', { name: 'Video controls' }),
    ).not.toBeInTheDocument();
    rerender(
      <VideoPlayer
        src="https://cdn.test/ready.mp4"
        mediaProps={{ controls: false }}
      />,
    );
    fireEvent.loadedData(screen.getByLabelText('Video player'));
    expect(screen.getByLabelText('Video player')).toHaveClass('opacity-100');
    expect(screen.queryByAltText('Video unavailable')).not.toBeInTheDocument();
  });
});
