/** The query parameter that holds the open post, so a link opens the same panel. */
export const CALENDAR_POST_PARAM = 'post';

/**
 * Mirrors the post open in the side panel into the address bar (`?post=<id>`)
 * in place: no history entry, and every other parameter, such as the filters,
 * stays.
 */
export function writeCalendarPostId(postId: string | null): void {
  const params = new URLSearchParams(window.location.search);
  if (postId) {
    params.set(CALENDAR_POST_PARAM, postId);
  } else {
    params.delete(CALENDAR_POST_PARAM);
  }
  const query = params.toString();
  window.history.replaceState(
    window.history.state,
    '',
    `${window.location.pathname}${query ? `?${query}` : ''}${window.location.hash}`,
  );
}
