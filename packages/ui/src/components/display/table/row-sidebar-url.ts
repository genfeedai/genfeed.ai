/**
 * The record a table's row sidebar shows lives in the URL as `?selected=<id>`,
 * so a refresh, Back or a shared link reopens it. Native `replaceState` keeps
 * the Next.js router's search params in sync without a navigation.
 */
const SELECTED_ROW_PARAM = 'selected';

export function readSelectedRowId(): string | null {
  if (typeof window === 'undefined') {
    return null;
  }
  const id = new URLSearchParams(window.location.search).get(
    SELECTED_ROW_PARAM,
  );
  return id && id.length > 0 ? id : null;
}

export function writeSelectedRowId(id: string): void {
  if (typeof window === 'undefined') {
    return;
  }
  const url = new URL(window.location.href);
  if (url.searchParams.get(SELECTED_ROW_PARAM) === id) {
    return;
  }
  url.searchParams.set(SELECTED_ROW_PARAM, id);
  window.history.replaceState(
    window.history.state,
    '',
    `${url.pathname}${url.search}${url.hash}`,
  );
}
