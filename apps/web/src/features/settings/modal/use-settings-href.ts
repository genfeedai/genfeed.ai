'use client';

import {
  APP_ROUTES,
  getSettingsModalPageId,
  parseSettingsModalPageId,
  SETTINGS_MODAL_PARAM,
  SETTINGS_MODAL_SCOPES,
} from '@genfeedai/contracts/constants';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import { usePathname, useSearchParams } from 'next/navigation';
import { useCallback } from 'react';
import {
  SETTINGS_MODAL_PAGE_IDS,
  SETTINGS_MODAL_SUBPAGE_IDS,
} from './settings-modal-page-ids';
import { buildSettingsModalHref } from './use-settings-modal';

/**
 * `useOrgUrl().href` for links between settings pages. Inside the Settings
 * modal a settings path becomes the modal on that page, over the same page of
 * the app, so following a link or a tab never leaves the modal. A path the
 * modal has no page for keeps its own address.
 */
export function useSettingsHref(): (path: string) => string {
  const { href } = useOrgUrl();
  const pathname = usePathname();
  const searchString = useSearchParams()?.toString() ?? '';

  return useCallback(
    (path: string) => {
      const current = parseSettingsModalPageId(
        new URLSearchParams(searchString).get(SETTINGS_MODAL_PARAM),
      );
      const target = new URL(path, 'https://settings.invalid');
      const settingsRoot = `${APP_ROUTES.SETTINGS.ROOT}/`;
      if (!current || !target.pathname.startsWith(settingsRoot)) {
        return href(path);
      }

      const [page, subpage, ...rest] = target.pathname
        .slice(settingsRoot.length)
        .split('/');
      // Usage is a page of the brand and of the organization: the open scope wins.
      const scope = [current.scope, ...SETTINGS_MODAL_SCOPES].find(
        (candidate) => SETTINGS_MODAL_PAGE_IDS[candidate].includes(page),
      );
      if (
        !scope ||
        rest.length > 0 ||
        (subpage &&
          !SETTINGS_MODAL_SUBPAGE_IDS[scope]?.[page]?.includes(subpage))
      ) {
        return href(path);
      }

      return `${buildSettingsModalHref(
        pathname,
        searchString,
        getSettingsModalPageId(scope, page, subpage),
        target.searchParams,
      )}${target.hash}`;
    },
    [href, pathname, searchString],
  );
}
