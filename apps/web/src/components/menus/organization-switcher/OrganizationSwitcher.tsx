'use client';

import { useAccessState } from '@genfeedai/contexts/providers/access-state/access-state.provider';
import { useRoutedOrganization } from '@genfeedai/contexts/user/organization-context/organization-context';
import { useOptionalUser } from '@genfeedai/contexts/user/user-context/user-context';
import { ButtonVariant, PlatformRole } from '@genfeedai/contracts';
import {
  APP_ROUTES,
  CONNECTORS_MODAL_PARAM,
  carryModalParams,
  createOrganizationAppRoute,
  getOrgSwitchHref,
  SETTINGS_MODAL_PARAM,
  withModalParam,
} from '@genfeedai/contracts/constants';
import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import { useAuthedService } from '@genfeedai/hooks/auth/use-authed-service/use-authed-service';
import { getOrganizationLimitForTier } from '@genfeedai/pricing';
import { NotificationsService } from '@genfeedai/services/core/notifications.service';
import { OrganizationsService } from '@genfeedai/services/organization/organizations.service';
import SwitcherDropdown from '@ui/menus/switcher-dropdown/SwitcherDropdown';
import {
  SWITCHER_CHEVRON_CLASSNAME,
  SWITCHER_TRIGGER_OPEN_CLASSNAME,
} from '@ui/menus/switchers/switcher-trigger.classes';
import { BrandAvatar } from '@ui/primitives/brand-avatar';
import { Button } from '@ui/primitives/button';
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogTitle,
} from '@ui/primitives/dialog';
import { SHELL_CHROME_FOCUS_CLASS } from '@ui-constants/shell-chrome.constant';
import { ChevronsUpDown, Plug, Settings } from 'lucide-react';
import dynamic from 'next/dynamic';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useSubscription } from '@/hooks/data/subscription/use-subscription/use-subscription';
import { useIsDesktopClient } from '@/hooks/ui/use-is-desktop-client/use-is-desktop-client';
import { getDesktopBridge } from '@/lib/desktop/runtime';

const CREATE_PARAM = 'createOrganization';

// Loaded on first "New Organization": its zod form validation and form
// primitives stay out of the first-load JavaScript of every protected route.
const LazyCreateOrganizationDialog = dynamic(
  () => import('./CreateOrganizationDialog'),
  { ssr: false },
);

// The switcher is mounted twice (desktop and the CSS-hidden mobile one) and
// both see the same failure: tell the member once.
const notifiedSwitchFailures = new WeakSet<object>();

interface OrganizationSwitcherProps {
  compactOnMobile?: boolean;
  subscriptionTier?: string | null;
}

export default function OrganizationSwitcher({
  compactOnMobile = false,
  subscriptionTier,
}: OrganizationSwitcherProps = {}) {
  const getOrgsService = useAuthedService((token: string) =>
    OrganizationsService.getInstance(token),
  );
  const { isSubscriptionActive } = useSubscription();
  const { isLoading: isAccessLoading, isSuperAdmin } = useAccessState();
  // Like the Admin rail entry, desktop may offer a browser handoff when
  // the proxy cannot establish the caller's IP for privileged requests.
  const isDesktop = useIsDesktopClient();
  const platformRole = useOptionalUser()?.currentUser?.platformRole;
  const isAdminInBrowser =
    isDesktop && platformRole === PlatformRole.SUPERADMIN && !isSuperAdmin;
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
    organizations: orgs,
    pendingOrganizationId,
    status,
    switchFailure,
    switchOrganization,
  } = useRoutedOrganization();
  const translate = useTranslations('ui.organizationSwitcher');
  const isLoading = status === 'loading';
  const isSwitching = status === 'switching';
  const [isCreateOpen, setIsCreateOpen] = useState(false);
  // Stays true after the first open so the dialog can animate closed.
  const [hasRequestedCreate, setHasRequestedCreate] = useState(false);
  const openCreateDialog = useCallback(() => {
    setHasRequestedCreate(true);
    setIsCreateOpen(true);
  }, []);
  // The chosen organization shows at once, from the member's own list, rather
  // than after the switch has been confirmed.
  const activeOrgId = pendingOrganizationId ?? confirmedOrganizationId;
  const activeOrg = orgs.find((o) => o.id === activeOrgId);
  const organizationLimit = getOrganizationLimitForTier(subscriptionTier);
  const hasOwnershipMetadata = orgs.some(
    (org) => typeof org.isOwner === 'boolean',
  );
  const organizationCountForLimit = hasOwnershipMetadata
    ? orgs.filter((org) => org.isOwner).length
    : orgs.length;
  const canCreateHere =
    isSuperAdmin ||
    (isSubscriptionActive &&
      (organizationLimit === null ||
        organizationCountForLimit < organizationLimit));
  const ready = !isAccessLoading && !isLoading;
  const canCreateOrganization =
    ready && (canCreateHere || (isAdminInBrowser && activeOrg?.slug));

  const handleCreate = () => {
    if (canCreateHere) {
      openCreateDialog();
      return;
    }
    const bridge = getDesktopBridge();
    if (!bridge || !activeOrg?.slug) {
      NotificationsService.getInstance().error(translate('createUnavailable'));
      return;
    }
    const href = createOrganizationAppRoute(
      activeOrg.slug,
      APP_ROUTES.WORKSPACE.OVERVIEW,
    );
    void bridge.app.openExternalPath(`${href}?${CREATE_PARAM}=1`).catch(() => {
      NotificationsService.getInstance().error(translate('createUnavailable'));
    });
  };

  // The URL requests a dialog only. The browser independently checks access.
  const requestedInBrowser =
    ready && new URLSearchParams(searchString).get(CREATE_PARAM) === '1';
  const handleOpenChange = useCallback(
    (open: boolean) => {
      setIsCreateOpen(open);
      if (!open && requestedInBrowser) {
        const url = new URL(window.location.href);
        url.searchParams.delete(CREATE_PARAM);
        window.history.replaceState(null, '', url);
      }
    },
    [requestedInBrowser],
  );

  const handleSwitch = useCallback(
    async (orgId: string) => {
      if (isSwitching) {
        return;
      }
      if (orgId === activeOrgId) {
        return;
      }
      const target = orgs.find((organization) => organization.id === orgId);
      if (!target?.slug) {
        return;
      }
      // Prepare the destination while the activate call runs, so the address
      // can change the moment the switch is confirmed instead of waiting on a
      // server render.
      prefetch(
        carryModalParams(getOrgSwitchHref(target.slug, pathname), searchString),
      );
      const confirmedSlug = await switchOrganization(orgId);
      if (confirmedSlug) {
        // An open Settings or Connectors modal stays open across the switch.
        const current = locationRef.current;
        push(
          carryModalParams(
            getOrgSwitchHref(confirmedSlug, current.pathname),
            current.searchString,
          ),
        );
      }
    },
    [
      activeOrgId,
      isSwitching,
      orgs,
      pathname,
      prefetch,
      push,
      searchString,
      switchOrganization,
    ],
  );

  // use-effect-audit: ignore raises one notification per failed organization switch
  useEffect(() => {
    if (!switchFailure || notifiedSwitchFailures.has(switchFailure)) {
      return;
    }
    notifiedSwitchFailures.add(switchFailure);
    NotificationsService.getInstance().error(translate('switchFailed'));
  }, [switchFailure, translate]);

  const displayLabel = activeOrg?.label ?? 'Organization';
  const items = [
    ...orgs.map((o) => ({
      id: o.id,
      imageUrl: o.logoUrl || undefined,
      isActive: o.id === activeOrgId,
      label: o.label,
      trailingAction: {
        ariaLabel: `Open ${o.label} settings`,
        icon: Settings,
        href: withModalParam(
          createOrganizationAppRoute(o.slug, APP_ROUTES.WORKSPACE.OVERVIEW),
          SETTINGS_MODAL_PARAM,
          'organization/general',
        ),
        onAction: () => {},
      },
      extraTrailingActions: [
        {
          ariaLabel: `Open ${o.label} connectors`,
          icon: Plug,
          href: withModalParam(
            createOrganizationAppRoute(o.slug, APP_ROUTES.WORKSPACE.OVERVIEW),
            CONNECTORS_MODAL_PARAM,
            'agents',
          ),
          onAction: () => {},
        },
      ],
    })),
  ];

  return (
    <>
      <SwitcherDropdown
        minWidth={240}
        items={items}
        renderTrigger={({ isOpen }) => (
          // Same h-8 chip as the brand switcher. The old size-9 rail tile
          // sat in the topbar band and made that row taller than its neighbors.
          <Button
            type="button"
            variant={ButtonVariant.UNSTYLED}
            withWrapper={false}
            ariaLabel={`Switch organization, ${displayLabel}`}
            data-testid="organization-switcher-trigger"
            title={displayLabel}
            className={cn(
              'flex h-8 w-max max-w-52 min-w-0 cursor-pointer items-center gap-2 rounded-md px-1.5 text-left transition-colors duration-150 hover:bg-foreground/5',
              SHELL_CHROME_FOCUS_CLASS,
              compactOnMobile && 'gap-0 px-1 md:gap-2 md:px-1.5',
              isSwitching && 'cursor-not-allowed opacity-50',
              isOpen && SWITCHER_TRIGGER_OPEN_CLASSNAME,
            )}
          >
            <BrandAvatar
              alt={displayLabel}
              name={displayLabel}
              size="xs"
              src={activeOrg?.logoUrl}
            />
            <span
              className={cn(
                'min-w-0 truncate text-sm font-medium leading-none text-foreground',
                compactOnMobile && 'hidden md:inline',
              )}
            >
              {displayLabel}
            </span>
            <ChevronsUpDown
              className={cn(
                SWITCHER_CHEVRON_CLASSNAME,
                compactOnMobile && 'hidden md:block',
              )}
            />
          </Button>
        )}
        onSelect={(id) => void handleSwitch(id)}
        isDisabled={isSwitching}
        isLoading={isLoading}
        emptyMessage="No organizations"
        hasSearch={orgs.length >= 5}
        footerActions={
          canCreateOrganization
            ? [
                {
                  label: 'New Organization',
                  onAction: handleCreate,
                },
              ]
            : []
        }
      />

      {requestedInBrowser && !canCreateHere && (
        <Dialog open onOpenChange={handleOpenChange}>
          <DialogContent size="sm" aria-describedby={undefined}>
            <DialogBody>
              <DialogTitle>{translate('createUnavailable')}</DialogTitle>
            </DialogBody>
          </DialogContent>
        </Dialog>
      )}
      {(hasRequestedCreate || (requestedInBrowser && canCreateHere)) && (
        <LazyCreateOrganizationDialog
          getOrgsService={getOrgsService}
          isOpen={isCreateOpen || (requestedInBrowser && canCreateHere)}
          onOpenChange={handleOpenChange}
        />
      )}
    </>
  );
}
