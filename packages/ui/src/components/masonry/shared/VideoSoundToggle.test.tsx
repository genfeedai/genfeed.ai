import { fireEvent, render, screen } from '@testing-library/react';
import VideoSoundToggle from '@ui/masonry/shared/VideoSoundToggle';
import { createRef, type RefObject } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

function renderWithVideo(): {
  play: ReturnType<typeof vi.fn>;
  unmount: () => void;
  video: HTMLVideoElement;
} {
  const video = document.createElement('video');
  video.muted = true;
  const play = vi.fn(() => Promise.resolve());
  video.play = play as unknown as HTMLVideoElement['play'];
  const videoRef =
    createRef<HTMLVideoElement>() as RefObject<HTMLVideoElement | null>;
  (videoRef as { current: HTMLVideoElement | null }).current = video;
  const { unmount } = render(<VideoSoundToggle videoRef={videoRef} />);
  return { play, unmount, video };
}

describe('VideoSoundToggle', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('starts as a crossed speaker that offers to turn sound on', () => {
    renderWithVideo();

    const toggle = screen.getByRole('button', { name: 'Turn sound on' });
    expect(toggle).toHaveAttribute('aria-pressed', 'false');
    expect(toggle).toHaveClass('bg-black');
    expect(toggle.querySelector('.animate-ping')).toBeNull();
  });

  it('turns sound on with one click and plays the clip', () => {
    const { play, video } = renderWithVideo();

    fireEvent.click(screen.getByRole('button', { name: 'Turn sound on' }));

    expect(video.muted).toBe(false);
    expect(video.volume).toBe(1);
    expect(play).toHaveBeenCalledTimes(1);
    expect(
      screen.getByRole('button', { name: 'Turn sound off' }),
    ).toHaveAttribute('aria-pressed', 'true');
  });

  it('mutes again on the next click without restarting the clip', () => {
    const { play, video } = renderWithVideo();

    fireEvent.click(screen.getByRole('button', { name: 'Turn sound on' }));
    fireEvent.click(screen.getByRole('button', { name: 'Turn sound off' }));

    expect(video.muted).toBe(true);
    expect(play).toHaveBeenCalledTimes(1);
    expect(
      screen.getByRole('button', { name: 'Turn sound on' }),
    ).toBeInTheDocument();
  });

  it('falls back to a muted clip when the browser refuses sound', async () => {
    const { play, video } = renderWithVideo();
    play.mockReturnValueOnce(Promise.reject(new Error('NotAllowedError')));

    fireEvent.click(screen.getByRole('button', { name: 'Turn sound on' }));

    await vi.waitFor(() => expect(video.muted).toBe(true));
    expect(
      await screen.findByRole('button', { name: 'Turn sound on' }),
    ).toBeInTheDocument();
    // The muted retry keeps the clip playing instead of leaving it paused.
    await vi.waitFor(() => expect(play).toHaveBeenCalledTimes(2));
  });

  it('does not restart a preview that was paused before sound began', async () => {
    const { play } = renderWithVideo();
    const request = Promise.withResolvers<void>();
    play.mockReturnValueOnce(request.promise);

    fireEvent.click(screen.getByRole('button', { name: 'Turn sound on' }));
    // Pausing the clip is what makes the browser abort its pending play.
    request.reject(new DOMException('Interrupted by pause()', 'AbortError'));
    await request.promise.catch(() => undefined);
    await Promise.resolve();

    expect(play).toHaveBeenCalledTimes(1);
  });

  it('leaves a hidden preview silent and stopped when the browser refuses sound late', async () => {
    const { play, unmount, video } = renderWithVideo();
    const request = Promise.withResolvers<void>();
    play.mockReturnValueOnce(request.promise);

    fireEvent.click(screen.getByRole('button', { name: 'Turn sound on' }));
    unmount();
    request.reject(new DOMException('Refused', 'NotAllowedError'));

    await vi.waitFor(() => expect(video.muted).toBe(true));
    expect(play).toHaveBeenCalledTimes(1);
  });

  it('keeps the click away from the tile underneath it', () => {
    const onTileClick = vi.fn();
    const video = document.createElement('video');
    video.muted = true;
    video.play = vi.fn(() => Promise.resolve()) as HTMLVideoElement['play'];
    const videoRef = { current: video } as RefObject<HTMLVideoElement | null>;
    render(
      <div onClick={onTileClick} role="presentation">
        <VideoSoundToggle videoRef={videoRef} />
      </div>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Turn sound on' }));

    expect(onTileClick).not.toHaveBeenCalled();
  });
});
