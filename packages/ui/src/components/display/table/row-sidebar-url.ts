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

/** Back and Forward change the URL without a render; follow them. */
export function subscribeToSelectedRowId(onChange: () => void): () => void {
  window.addEventListener('popstate', onChange);
  return () => window.removeEventListener('popstate', onChange);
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
  // `null`, not the current state: the Next.js router skips its own sync for a
  // state that carries its markers, and copies its internals onto `null`.
  window.history.replaceState(
    null,
    '',
    `${url.pathname}${url.search}${url.hash}`,
  );
}
