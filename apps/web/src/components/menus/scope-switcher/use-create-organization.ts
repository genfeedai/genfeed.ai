'use client';

import { useAccessState } from '@genfeedai/contexts/providers/access-state/access-state.provider';
import { useBrand } from '@genfeedai/contexts/user/brand-context/brand-context';
import { useOptionalUser } from '@genfeedai/contexts/user/user-context/user-context';
import { PlatformRole } from '@genfeedai/contracts';
import {
  APP_ROUTES,
  createOrganizationAppRoute,
} from '@genfeedai/contracts/constants';
import { getOrganizationLimitForTier } from '@genfeedai/pricing';
import { NotificationsService } from '@genfeedai/services/core/notifications.service';
import { useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { useSubscription } from '@/hooks/data/subscription/use-subscription/use-subscription';
import { useIsDesktopClient } from '@/hooks/ui/use-is-desktop-client/use-is-desktop-client';
import { getDesktopBridge } from '@/lib/desktop/runtime';
import type {
  CreateOrganizationDialogsProps,
  UseCreateOrganizationOptions,
} from '@/props/ui/scope-switcher.props';

const CREATE_PARAM = 'createOrganization';

/** Whether the member may add an organization, and the dialog that does it. */
export function useCreateOrganization({
  activeOrganization,
  isLoading,
  organizations,
}: UseCreateOrganizationOptions) {
  const translate = useTranslations('ui.scopeSwitcher');
  const { settings } = useBrand();
  const { isSubscriptionActive } = useSubscription();
  const { isLoading: isAccessLoading, isSuperAdmin } = useAccessState();
  // Like Admin, desktop may offer a browser handoff when the proxy cannot
  // establish the caller's IP for privileged requests.
  const isDesktop = useIsDesktopClient();
  const platformRole = useOptionalUser()?.currentUser?.platformRole;
  const isAdminInBrowser =
    isDesktop && platformRole === PlatformRole.SUPERADMIN && !isSuperAdmin;
  const searchParams = useSearchParams();
  const [isOpen, setIsOpen] = useState(false);
  // Stays true after the first open so the dialog can animate closed.
  const [hasBeenOpened, setHasBeenOpened] = useState(false);

  const limit = getOrganizationLimitForTier(settings?.subscriptionTier);
  const hasOwnershipMetadata = organizations.some(
    ({ isOwner }) => typeof isOwner === 'boolean',
  );
  const countForLimit = hasOwnershipMetadata
    ? organizations.filter(({ isOwner }) => isOwner).length
    : organizations.length;
  const canCreateHere =
    isSuperAdmin ||
    (isSubscriptionActive && (limit === null || countForLimit < limit));
  const isReady = !isAccessLoading && !isLoading;
  // The URL requests a dialog only. The browser independently checks access.
  const isRequestedByUrl = isReady && searchParams?.get(CREATE_PARAM) === '1';

  const create = () => {
    if (canCreateHere) {
      setHasBeenOpened(true);
      setIsOpen(true);
      return;
    }
    const notifyUnavailable = () =>
      NotificationsService.getInstance().error(translate('createUnavailable'));
    const bridge = getDesktopBridge();
    if (!bridge || !activeOrganization?.slug) {
      notifyUnavailable();
      return;
    }
    const href = createOrganizationAppRoute(
      activeOrganization.slug,
      APP_ROUTES.WORKSPACE.OVERVIEW,
    );
    void bridge.app
      .openExternalPath(`${href}?${CREATE_PARAM}=1`)
      .catch(notifyUnavailable);
  };

  const dialogs: CreateOrganizationDialogsProps = {
    isMounted: hasBeenOpened || (isRequestedByUrl && canCreateHere),
    isOpen: isOpen || (isRequestedByUrl && canCreateHere),
    isRefused: isRequestedByUrl && !canCreateHere,
    onOpenChange: (nextOpen) => {
      setIsOpen(nextOpen);
      if (!nextOpen && isRequestedByUrl) {
        const url = new URL(window.location.href);
        url.searchParams.delete(CREATE_PARAM);
        window.history.replaceState(null, '', url);
      }
    },
  };

  return {
    canCreate:
      isReady &&
      (canCreateHere ||
        (isAdminInBrowser && Boolean(activeOrganization?.slug))),
    create,
    dialogs,
  };
}
