import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import MediaPlayer from '@ui/media-player/MediaPlayer';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

class PreviewAudio extends EventTarget {
  src = '';
  preload = '';
  currentTime = 0;
  duration = 30;
  volume = 1;
  muted = false;
  paused = true;
  ended = false;
  play = vi.fn(async () => {
    this.paused = false;
    this.dispatchEvent(new Event('playing'));
  });
  pause = vi.fn(() => {
    this.paused = true;
    this.dispatchEvent(new Event('pause'));
  });
}
let audio = new PreviewAudio();
beforeEach(() =>
  vi.stubGlobal(
    'Audio',
    class extends PreviewAudio {
      constructor() {
        super();
        audio = this;
      }
    },
  ),
);
afterAll(() => vi.unstubAllGlobals());

describe('MediaPlayer', () => {
  it('allows toggling mute before first playback and carries muted state into audio', async () => {
    render(
      <MediaPlayer
        src="https://cdn.test/pre-mute.mp3"
        label="Pre-mute"
        variant="inspector"
      />,
    );
    const muteButton = screen.getByRole('button', {
      name: 'Mute preview for Pre-mute',
    });
    expect(muteButton).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(muteButton);
    const unmuteButton = screen.getByRole('button', {
      name: 'Unmute preview for Pre-mute',
    });
    expect(unmuteButton).toHaveAttribute('aria-pressed', 'true');

    fireEvent.click(
      screen.getByRole('button', { name: 'Play preview for Pre-mute' }),
    );
    await waitFor(() => expect(audio.play).toHaveBeenCalledOnce());
    expect(audio.muted).toBe(true);

    // Restore unmuted state for subsequent tests sharing the singleton element.
    fireEvent.click(unmuteButton);
    expect(audio.muted).toBe(false);
    fireEvent.click(
      screen.getByRole('button', { name: 'Pause preview for Pre-mute' }),
    );
  });

  it('shares playback, updates time immediately on seek, and reports load failures once', async () => {
    const onError = vi.fn();
    const { rerender } = render(
      <MediaPlayer
        src="https://cdn.test/voice.mp3"
        label="Voice"
        variant="inspector"
        onError={() => onError()}
      />,
    );
    fireEvent.click(
      screen.getByRole('button', { name: 'Play preview for Voice' }),
    );
    await waitFor(() => expect(audio.play).toHaveBeenCalled());
    act(() => audio.dispatchEvent(new Event('loadedmetadata')));
    const slider = screen.getByRole('slider', { name: 'Seek Voice' });
    expect(slider).toHaveAttribute('aria-valuemax', '30');
    expect(slider).toHaveClass('focus-visible:ring-2');

    fireEvent.keyDown(slider, { key: 'ArrowRight' });
    expect(audio.currentTime).toBe(5);
    expect(screen.getByText('0:05 / 0:30')).toBeInTheDocument();

    fireEvent.keyDown(slider, { key: 'PageUp' });
    expect(audio.currentTime).toBe(20);
    expect(screen.getByText('0:20 / 0:30')).toBeInTheDocument();

    fireEvent.keyDown(slider, { key: 'ArrowDown' });
    expect(audio.currentTime).toBe(15);

    fireEvent.keyDown(slider, { key: 'Home' });
    expect(audio.currentTime).toBe(0);

    fireEvent.keyDown(slider, { key: 'End' });
    expect(audio.currentTime).toBe(30);

    fireEvent.click(
      screen.getByRole('button', { name: 'Mute preview for Voice' }),
    );
    expect(audio.muted).toBe(true);
    act(() => audio.dispatchEvent(new Event('volumechange')));
    fireEvent.click(
      screen.getByRole('button', { name: 'Unmute preview for Voice' }),
    );
    expect(audio.muted).toBe(false);
    fireEvent.click(
      screen.getByRole('button', { name: 'Pause preview for Voice' }),
    );
    expect(audio.pause).toHaveBeenCalled();

    act(() => audio.dispatchEvent(new Event('error')));
    expect(screen.getByRole('alert')).toHaveTextContent('Preview failed');
    expect(onError).toHaveBeenCalledTimes(1);

    // Passing a new inline onError reference on re-render must not re-fire onError.
    rerender(
      <MediaPlayer
        src="https://cdn.test/voice.mp3"
        label="Voice"
        variant="inspector"
        onError={() => onError()}
      />,
    );
    expect(onError).toHaveBeenCalledTimes(1);
  });

  it('ignores AbortError when switching tracks mid-load without clobbering the active clip', async () => {
    const onErrorA = vi.fn();
    let rejectFirstPlay: ((reason?: unknown) => void) | undefined;
    audio.play
      .mockImplementationOnce(
        () =>
          new Promise<void>((_resolve, reject) => {
            rejectFirstPlay = reject;
          }),
      )
      .mockImplementationOnce(async () => {
        audio.paused = false;
        audio.dispatchEvent(new Event('playing'));
      });

    render(
      <>
        <MediaPlayer
          src="https://cdn.test/track-a.mp3"
          label="Track A"
          onError={onErrorA}
        />
        <MediaPlayer src="https://cdn.test/track-b.mp3" label="Track B" />
      </>,
    );

    fireEvent.click(
      screen.getByRole('button', { name: 'Play preview for Track A' }),
    );
    fireEvent.click(
      screen.getByRole('button', { name: 'Play preview for Track B' }),
    );

    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: 'Pause preview for Track B' }),
      ).toBeInTheDocument(),
    );

    await act(async () => {
      rejectFirstPlay?.(new DOMException('Interrupted', 'AbortError'));
      await Promise.resolve();
    });

    expect(onErrorA).not.toHaveBeenCalled();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Pause preview for Track B' }),
    ).toBeInTheDocument();
  });

  it('supports touch scrubbing on the waveform even when pointermove reports buttons=0', async () => {
    render(
      <MediaPlayer
        knownDuration={40}
        label="Touch"
        src="https://cdn.test/touch.mp3"
        variant="row"
      />,
    );
    const slider = screen.getByRole('slider', { name: 'Seek Touch' });
    vi.spyOn(slider, 'getBoundingClientRect').mockReturnValue({
      bottom: 28,
      height: 28,
      left: 0,
      right: 100,
      toJSON: () => ({}),
      top: 0,
      width: 100,
      x: 0,
      y: 0,
    });

    fireEvent.pointerDown(slider, {
      button: 0,
      clientX: 25,
      pointerId: 1,
      pointerType: 'touch',
    });
    await waitFor(() => expect(audio.currentTime).toBe(10));

    fireEvent.pointerMove(slider, {
      buttons: 0,
      clientX: 75,
      pointerId: 1,
      pointerType: 'touch',
    });
    expect(audio.currentTime).toBe(30);
    expect(screen.getByText('0:30 / 0:40')).toBeInTheDocument();

    fireEvent.pointerUp(slider, { pointerId: 1, pointerType: 'touch' });
    fireEvent.pointerMove(slider, {
      buttons: 0,
      clientX: 10,
      pointerId: 1,
      pointerType: 'touch',
    });
    expect(audio.currentTime).toBe(30);
  });

  it('re-applies playFrom seek position after loadedmetadata resets currentTime', async () => {
    render(
      <MediaPlayer
        knownDuration={34}
        label="SeekOnLoad"
        src="https://cdn.test/seek-on-load.mp3"
        variant="row"
      />,
    );

    fireEvent.keyDown(screen.getByRole('slider', { name: 'Seek SeekOnLoad' }), {
      key: 'ArrowRight',
    });
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: 'Pause preview for SeekOnLoad' }),
      ).toBeInTheDocument(),
    );

    // Simulate a browser resetting currentTime to 0 when metadata arrives for a new src.
    audio.currentTime = 0;
    audio.duration = 34;
    act(() => audio.dispatchEvent(new Event('loadedmetadata')));

    expect(audio.currentTime).toBe(5);
    expect(screen.getByText('0:05 / 0:34')).toBeInTheDocument();
  });

  it('resumes relative sources and stops modal playback on unmount', async () => {
    const { unmount } = render(
      <MediaPlayer src="/preview.mp3" label="Relative" stopOnUnmount />,
    );
    fireEvent.click(
      screen.getByRole('button', { name: 'Play preview for Relative' }),
    );
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: 'Pause preview for Relative' }),
      ).toBeInTheDocument(),
    );
    unmount();
    expect(audio.paused).toBe(true);
  });

  it('disables playback when no source is available', () => {
    render(<MediaPlayer label="Missing" />);
    expect(
      screen.getByRole('button', { name: 'Play preview for Missing' }),
    ).toBeDisabled();
  });

  it('starts an idle clip from the point pressed on its waveform', async () => {
    render(
      <MediaPlayer
        knownDuration={34}
        label="Idle"
        src="https://cdn.test/idle.mp3"
        variant="row"
      />,
    );
    expect(screen.getByText('0:00 / 0:34')).toBeInTheDocument();
    fireEvent.keyDown(screen.getByRole('slider', { name: 'Seek Idle' }), {
      key: 'ArrowRight',
    });
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: 'Pause preview for Idle' }),
      ).toBeInTheDocument(),
    );
    expect(audio.currentTime).toBe(5);
    expect(screen.getByText('0:05 / 0:34')).toBeInTheDocument();
  });

  it('lets tile caption clicks and pointerdown bubble to the parent card while isolating controls', () => {
    const onCardClick = vi.fn();
    const onCardPointerDown = vi.fn();
    render(
      <div onClick={onCardClick} onPointerDown={onCardPointerDown}>
        <MediaPlayer
          badge={<span>Voice</span>}
          knownDuration={24}
          label="Brand intro"
          meta="Rachel · en"
          src="https://cdn.test/intro.mp3"
          title="Warm narration for the brand intro"
          variant="tile"
        />
      </div>,
    );
    expect(screen.getByText('Voice')).toBeInTheDocument();
    expect(screen.getByText('Rachel · en')).toBeInTheDocument();
    expect(screen.getByText('0:00 / 0:24')).toBeInTheDocument();

    const title = screen.getByText('Warm narration for the brand intro');
    fireEvent.pointerDown(title);
    fireEvent.click(title);
    expect(onCardPointerDown).toHaveBeenCalledTimes(1);
    expect(onCardClick).toHaveBeenCalledTimes(1);

    const playButton = screen.getByRole('button', {
      name: 'Play preview for Brand intro',
    });
    fireEvent.pointerDown(playButton);
    fireEvent.click(playButton);
    expect(onCardPointerDown).toHaveBeenCalledTimes(1);
    expect(onCardClick).toHaveBeenCalledTimes(1);
  });

  it('renders only the play button for the button variant', () => {
    render(<MediaPlayer label="Pick" src="https://cdn.test/pick.mp3" />);
    expect(
      screen.getByRole('button', { name: 'Play preview for Pick' }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('slider')).not.toBeInTheDocument();
  });
});
