export type SegmentedRouteMatchMode = 'exact' | 'prefix';

export interface SegmentedRouteOption {
  href: string;
  isDisabled?: boolean;
  /** `exact` only matches the option's own path; `prefix` also matches below it. */
  matchMode?: SegmentedRouteMatchMode;
  /** Extra paths (or path plus query) that count as this option. */
  matchPaths?: readonly string[];
  value: string;
}

function splitHref(href: string) {
  const [path, search = ''] = href.split('?');
  return {
    full: search ? `${path}?${search}` : path,
    path,
    searchParams: new URLSearchParams(search),
  };
}

/**
 * The option whose link matches the current URL best, or undefined when none
 * does. An option's own query has to be present in the URL; unrelated params
 * and the order of params do not matter. An exact match beats a prefix match,
 * and among equal matches the option that names more query params wins.
 */
export function getActiveRouteValue(
  options: readonly SegmentedRouteOption[],
  pathname: string,
  search: string,
): string | undefined {
  const currentRoute = search ? `${pathname}?${search}` : pathname;
  const currentParams = new URLSearchParams(search);

  let best: { score: number; value: string } | null = null;
  for (const option of options) {
    if (option.isDisabled) {
      continue;
    }
    const route = splitHref(option.href);
    const queryMatches = Array.from(route.searchParams.keys()).every((key) => {
      const actual = currentParams.getAll(key);
      const expected = route.searchParams.getAll(key);
      return (
        actual.length === expected.length &&
        expected.every((value) => actual.includes(value))
      );
    });
    if (!queryMatches) {
      continue;
    }
    const isExact =
      option.matchPaths?.includes(pathname) ||
      option.matchPaths?.includes(currentRoute) ||
      currentRoute === route.full ||
      pathname === route.path;
    const isPrefix =
      pathname === route.path || pathname.startsWith(`${route.path}/`);

    let score = -1;
    if (option.matchMode === 'exact') {
      score = isExact ? 3 : -1;
    } else if (isExact) {
      score = 2;
    } else if (isPrefix) {
      score = 1;
    }
    if (score < 0) {
      continue;
    }
    score = score * 100 + route.searchParams.size;
    if (!best || score > best.score) {
      best = { score, value: option.value };
    }
  }
  return best?.value;
}
