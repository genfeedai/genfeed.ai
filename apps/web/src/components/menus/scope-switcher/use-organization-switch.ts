'use client';

import { useRoutedOrganization } from '@genfeedai/contexts/user/organization-context/organization-context';
import {
  APP_ROUTES,
  carryModalParams,
  getOrgSwitchHref,
} from '@genfeedai/contracts/constants';
import { NotificationsService } from '@genfeedai/services/core/notifications.service';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useCallback, useRef } from 'react';
import { getBrandSwitchHref } from '@/lib/navigation/operator-shell';

/** The page the member is on, in another organization or one of its brands. */
function getSwitchHref(
  nextOrgSlug: string,
  pathname: string,
  nextBrandSlug?: string,
): string {
  return nextBrandSlug
    ? getBrandSwitchHref({ nextBrandSlug, nextOrgSlug, pathname })
    : getOrgSwitchHref(nextOrgSlug, pathname);
}

/** The member's organizations, the one in use, and the way to another. */
export function useOrganizationSwitch() {
  const pathname = usePathname() ?? APP_ROUTES.ROOT;
  const { prefetch, push } = useRouter();
  const searchString = useSearchParams()?.toString() ?? '';
  // Where the member is now. A switch awaits the server, and the member may
  // close Settings or move on meanwhile: the address after the switch follows
  // that, not where they were when they picked the organization.
  const locationRef = useRef({ pathname, searchString });
  locationRef.current = { pathname, searchString };
  const {
    confirmedOrganizationId,
    organizations,
    pendingOrganizationId,
    status,
    switchOrganization,
  } = useRoutedOrganization();
  const translate = useTranslations('ui.scopeSwitcher');
  const isSwitching = status === 'switching';
  // The chosen organization shows at once, from the member's own list, rather
  // than after the switch has been confirmed.
  const activeOrganizationId = pendingOrganizationId ?? confirmedOrganizationId;

  /** Resolves with whether the app is on its way to the organization. */
  const selectOrganization = useCallback(
    async (organizationId: string, brandSlug?: string): Promise<boolean> => {
      if (isSwitching || organizationId === activeOrganizationId) {
        return false;
      }
      const target = organizations.find(({ id }) => id === organizationId);
      if (!target?.slug) {
        return false;
      }
      // Prepare the destination while the activate call runs, so the address
      // can change the moment the switch is confirmed instead of waiting on a
      // server render.
      prefetch(
        carryModalParams(
          getSwitchHref(target.slug, pathname, brandSlug),
          searchString,
        ),
      );
      const confirmedSlug = await switchOrganization(organizationId, () =>
        NotificationsService.getInstance().error(translate('switchFailed')),
      );
      if (confirmedSlug) {
        // An open Settings modal stays open across the switch.
        const current = locationRef.current;
        push(
          carryModalParams(
            getSwitchHref(confirmedSlug, current.pathname, brandSlug),
            current.searchString,
          ),
        );
      }
      return confirmedSlug !== null;
    },
    [
      activeOrganizationId,
      isSwitching,
      organizations,
      pathname,
      prefetch,
      push,
      searchString,
      switchOrganization,
      translate,
    ],
  );

  return {
    activeOrganization: organizations.find(
      ({ id }) => id === activeOrganizationId,
    ),
    isLoading: status === 'loading',
    isSwitching,
    organizations,
    selectOrganization,
  };
}
