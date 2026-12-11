/**
 * The record a table's row sidebar shows lives in the URL as `?selected=<id>`,
 * so a refresh, Back or a shared link reopens it. Native `replaceState` keeps
 * the Next.js router's search params in sync without a navigation.
 */
const SELECTED_ROW_PARAM = 'selected';
const NEXT_ROUTER_STATE_KEYS = new Set([
  '__NA',
  '_N',
  '__PRIVATE_NEXTJS_INTERNALS_TREE',
]);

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
  window.history.replaceState(
    customHistoryState(),
    '',
    `${url.pathname}${url.search}${url.hash}`,
  );
}

/**
 * The current entry's own state without the Next.js router's markers: the
 * router skips its sync for a state that carries them, and copies its
 * internals back onto what it is given.
 */
function customHistoryState(): Record<string, unknown> | null {
  const state: unknown = window.history.state;
  if (state === null || typeof state !== 'object') {
    return null;
  }
  const custom: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(state)) {
    if (!NEXT_ROUTER_STATE_KEYS.has(key)) {
      custom[key] = value;
    }
  }
  return Object.keys(custom).length > 0 ? custom : null;
}
