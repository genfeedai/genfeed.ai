'use client';

import {
  isSettingsModalPageId,
  SETTINGS_MODAL_PARAM,
  SETTINGS_PAGE_SELECTION_PARAMS,
  type SettingsModalPageId,
} from '@genfeedai/contracts/constants';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import { usePathname, useSearchParams } from 'next/navigation';
import { useCallback } from 'react';

/**
 * The page the URL points at: the same page and query, with `?settings=` set
 * to `pageId`, or removed. A page's selection belongs to that page, so the
 * previous one's is dropped and `selection` is what the next page opens with.
 */
export function buildSettingsModalHref(
  pathname: string,
  searchString: string,
  pageId: string | null,
  selection?: URLSearchParams,
): string {
  const params = new URLSearchParams(searchString);
  for (const param of SETTINGS_PAGE_SELECTION_PARAMS) {
    params.delete(param);
  }
  for (const [key, value] of selection ?? []) {
    params.set(key, value);
  }
  if (pageId) {
    params.set(SETTINGS_MODAL_PARAM, pageId);
  } else {
    params.delete(SETTINGS_MODAL_PARAM);
  }
  const query = params.toString();

  return query ? `${pathname}?${query}` : pathname;
}

/**
 * Hrefs that open the Settings window over the current page, for `<Link>`s. A
 * brand page with no brand in scope opens the organization's brands, where one
 * is picked first.
 */
export function useSettingsModalHref(): (
  pageId: SettingsModalPageId,
  selection?: URLSearchParams,
) => string {
  const pathname = usePathname();
  // Null outside the app router (a static shell, a test): no query to keep.
  const searchString = useSearchParams()?.toString() ?? '';
  const hasBrandScope = Boolean(useOrgUrl().brandSlug);

  return useCallback(
    (pageId: SettingsModalPageId, selection?: URLSearchParams) =>
      buildSettingsModalHref(
        pathname,
        searchString,
        pageId.startsWith('brand/') && !hasBrandScope
          ? 'organization/brands'
          : pageId,
        selection,
      ),
    [hasBrandScope, pathname, searchString],
  );
}

/**
 * `useOrgUrl().href` that also takes the `APP_ROUTES.SETTINGS` paths: those
 * open the Settings window over the current page, so following one never leaves
 * what the person was doing. Any other path keeps its own address.
 */
export function useSettingsHref(): (path: string) => string {
  const { href } = useOrgUrl();
  const settingsModalHref = useSettingsModalHref();

  return useCallback(
    (path: string) => {
      const target = new URL(path, 'https://settings.invalid');
      const pageId = target.searchParams.get(SETTINGS_MODAL_PARAM);
      if (!isSettingsModalPageId(pageId)) {
        return href(path);
      }
      target.searchParams.delete(SETTINGS_MODAL_PARAM);

      return `${settingsModalHref(pageId, target.searchParams)}${target.hash}`;
    },
    [href, settingsModalHref],
  );
}
