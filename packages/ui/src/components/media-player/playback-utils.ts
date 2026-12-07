import { formatDuration } from '@genfeedai/helpers/video-duration.helper';

/** Keyboard seek step in seconds for audio and video scrubbers. */
export const PLAYBACK_SEEK_STEP_SECONDS = 5;
export const PLAYBACK_SEEK_LARGE_STEP_SECONDS = 15;

/** A streamed or unfinished file reports `Infinity` or `NaN`; treat that as unknown. */
export function readFiniteDuration(
  media: { duration: number } | null | undefined,
): number {
  return media && Number.isFinite(media.duration) && media.duration > 0
    ? media.duration
    : 0;
}

/**
 * Clamp a playback position into `[0, duration]` when duration is known, or
 * `[0, Infinity)` when duration is not yet loaded.
 */
export function clampPlaybackTime(time: number, duration: number): number {
  if (!Number.isFinite(time) || time <= 0) {
    return 0;
  }
  return duration > 0 ? Math.min(time, duration) : time;
}

/**
 * Shared playback timestamp formatting (`m:ss / m:ss` when total duration is
 * known or requested, otherwise `m:ss`).
 */
export function formatPlaybackTime(
  currentTime: number,
  duration: number,
  options: { alwaysShowTotal?: boolean } = {},
): string {
  const safeDuration = Number.isFinite(duration) && duration > 0 ? duration : 0;
  const safeCurrent = clampPlaybackTime(currentTime, safeDuration);

  if (options.alwaysShowTotal || safeDuration > 0) {
    return `${formatDuration(safeCurrent)} / ${formatDuration(safeDuration)}`;
  }

  return formatDuration(safeCurrent);
}

/**
 * `HTMLMediaElement.play()` rejects with `AbortError` when interrupted by a
 * pause, source switch, or unmount — that is normal control flow, not a load failure.
 */
export function isPlaybackAbortError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'name' in error &&
    error.name === 'AbortError'
  );
}

/**
 * Compare two media URLs safely (resolving relative paths against `document.baseURI`
 * when available, and falling back to string equality for malformed strings).
 */
export function urlsMatch(
  left: string | null | undefined,
  right: string | null | undefined,
): boolean {
  if (!left || !right) {
    return false;
  }

  try {
    const base = typeof document !== 'undefined' ? document.baseURI : undefined;
    return new URL(left, base).href === new URL(right, base).href;
  } catch {
    return left === right;
  }
}

/**
 * Safely start playback on a media element, ignoring `AbortError` interruptions
 * and forwarding real playback failures.
 */
export function playMediaElement(
  media: HTMLMediaElement,
  onPlaybackError?: (error: unknown) => void,
): void {
  const playPromise = media.play();
  if (!playPromise || typeof playPromise.catch !== 'function') {
    return;
  }
  playPromise.catch((error: unknown) => {
    if (isPlaybackAbortError(error)) {
      return;
    }
    onPlaybackError?.(error);
  });
}
