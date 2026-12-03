/**
 * The loading flag a list page reads before it may show its empty state.
 *
 * React Query reports `isLoading: false` for a query that is held (`enabled:
 * false`) until the org, brand or identity it needs is known. A page that
 * renders "no items" from `items.length === 0 && !isLoading` then paints the
 * empty state and its call to action, flips to the skeleton when the scope
 * resolves, and only then shows the data.
 *
 * Pass `isHeld` when the read waits for something that will arrive (scope,
 * identity). Do not pass it for a read that is deliberately off (no search
 * term, a closed dialog): that one is not loading and has nothing to wait for.
 * Data already in the cache is never "loading", held or not.
 */
export function resolveQueryLoading(
  query: { isLoading: boolean; isPending: boolean },
  isHeld: boolean,
): boolean {
  return query.isLoading || (isHeld && query.isPending);
}
