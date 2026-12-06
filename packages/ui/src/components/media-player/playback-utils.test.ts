import { describe, expect, it, vi } from 'vitest';
import {
  clampPlaybackTime,
  formatPlaybackTime,
  isPlaybackAbortError,
  playMediaElement,
  readFiniteDuration,
  urlsMatch,
} from './playback-utils';

describe('playback-utils', () => {
  it('reads only positive finite durations', () => {
    expect(readFiniteDuration({ duration: 42.5 })).toBe(42.5);
    expect(readFiniteDuration({ duration: Number.POSITIVE_INFINITY })).toBe(0);
    expect(readFiniteDuration({ duration: Number.NaN })).toBe(0);
    expect(readFiniteDuration({ duration: -5 })).toBe(0);
    expect(readFiniteDuration(null)).toBe(0);
  });

  it('clamps playback timestamps to valid bounds', () => {
    expect(clampPlaybackTime(-3, 30)).toBe(0);
    expect(clampPlaybackTime(Number.NaN, 30)).toBe(0);
    expect(clampPlaybackTime(45, 30)).toBe(30);
    expect(clampPlaybackTime(12, 0)).toBe(12);
  });

  it('formats playback timestamps consistently across audio and video', () => {
    expect(formatPlaybackTime(5, 75)).toBe('0:05 / 1:15');
    expect(formatPlaybackTime(5, 0)).toBe('0:05');
    expect(formatPlaybackTime(0, 0, { alwaysShowTotal: true })).toBe(
      '0:00 / 0:00',
    );
  });

  it('recognizes AbortError interruptions without masking real errors', () => {
    expect(
      isPlaybackAbortError(new DOMException('Stopped', 'AbortError')),
    ).toBe(true);
    expect(isPlaybackAbortError(new Error('Network failed'))).toBe(false);
    expect(isPlaybackAbortError(null)).toBe(false);
  });

  it('compares relative, absolute, and malformed URLs without throwing', () => {
    expect(urlsMatch('/clip.mp3', `${document.baseURI}clip.mp3`)).toBe(true);
    expect(urlsMatch('https://cdn.test/a.mp3', 'https://cdn.test/b.mp3')).toBe(
      false,
    );
    expect(urlsMatch('http://[bad', 'http://[bad')).toBe(true);
    expect(urlsMatch('', 'https://cdn.test/a.mp3')).toBe(false);
  });

  it('forwards non-abort playback failures and ignores AbortError', async () => {
    const onError = vi.fn();
    const abortMedia = {
      play: vi
        .fn()
        .mockRejectedValue(new DOMException('Interrupted', 'AbortError')),
    } as unknown as HTMLMediaElement;
    playMediaElement(abortMedia, onError);
    await Promise.resolve();
    expect(onError).not.toHaveBeenCalled();

    const realError = new Error('Decode failed');
    const brokenMedia = {
      play: vi.fn().mockRejectedValue(realError),
    } as unknown as HTMLMediaElement;
    playMediaElement(brokenMedia, onError);
    await Promise.resolve();
    expect(onError).toHaveBeenCalledWith(realError);
  });
});
