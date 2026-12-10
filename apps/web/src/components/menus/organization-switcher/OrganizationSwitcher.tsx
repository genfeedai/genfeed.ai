'use client';

import { useAccessState } from '@genfeedai/contexts/providers/access-state/access-state.provider';
import { useRoutedOrganization } from '@genfeedai/contexts/user/organization-context/organization-context';
import { ButtonVariant } from '@genfeedai/contracts';
import {
  ALL_ORGANIZATIONS_SCOPE_ID,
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
import { SHELL_CHROME_FOCUS_CLASS } from '@ui-constants/shell-chrome.constant';
import { ChevronsUpDown, Layers, Plug, Settings } from 'lucide-react';
import dynamic from 'next/dynamic';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useState } from 'react';
import { useOptionalModalOrganizationScope } from '@/components/shell/modal-organization-scope.context';
import { useSubscription } from '@/hooks/data/subscription/use-subscription/use-subscription';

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
  /** Offer the client-side "All organizations" option inside Settings/Connectors modals (#12762). */
  allowAllScope?: boolean;
  compactOnMobile?: boolean;
  subscriptionTier?: string | null;
}

export default function OrganizationSwitcher({
  allowAllScope = false,
  compactOnMobile = false,
  subscriptionTier,
}: OrganizationSwitcherProps = {}) {
  const modalScope = useOptionalModalOrganizationScope();
  const getOrgsService = useAuthedService((token: string) =>
    OrganizationsService.getInstance(token),
  );
  const { isSubscriptionActive } = useSubscription();
  const { isLoading: isAccessLoading, isSuperAdmin } = useAccessState();
  const pathname = usePathname() ?? APP_ROUTES.ROOT;
  const { prefetch, push } = useRouter();
  const searchString = useSearchParams()?.toString() ?? '';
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
  const canSelectAll =
    allowAllScope &&
    orgs.length > 1 &&
    Boolean(modalScope?.canUseAllOrganizations);
  const isAllSelected = canSelectAll && Boolean(modalScope?.isAllOrganizations);
  const organizationLimit = getOrganizationLimitForTier(subscriptionTier);
  const hasOwnershipMetadata = orgs.some(
    (org) => typeof org.isOwner === 'boolean',
  );
  const organizationCountForLimit = hasOwnershipMetadata
    ? orgs.filter((org) => org.isOwner).length
    : orgs.length;
  const canCreateOrganization =
    !isAccessLoading &&
    !isLoading &&
    (isSuperAdmin ||
      (isSubscriptionActive &&
        (organizationLimit === null ||
          organizationCountForLimit < organizationLimit)));

  const handleSwitch = useCallback(
    async (orgId: string) => {
      if (isSwitching) {
        return;
      }
      if (orgId === ALL_ORGANIZATIONS_SCOPE_ID) {
        if (canSelectAll) {
          modalScope?.setAllOrganizations(true);
        }
        return;
      }
      if (isAllSelected) {
        modalScope?.setAllOrganizations(false);
        if (orgId === activeOrgId) {
          return;
        }
      } else if (orgId === activeOrgId) {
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
        push(
          carryModalParams(
            getOrgSwitchHref(confirmedSlug, pathname),
            searchString,
          ),
        );
      }
    },
    [
      activeOrgId,
      canSelectAll,
      isAllSelected,
      isSwitching,
      modalScope,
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

  const displayLabel = isAllSelected
    ? translate('allOrganizations')
    : (activeOrg?.label ?? 'Organization');
  const items = [
    ...(canSelectAll
      ? [
          {
            icon: Layers,
            id: ALL_ORGANIZATIONS_SCOPE_ID,
            isActive: isAllSelected,
            isPinned: true,
            label: translate('allOrganizations'),
          },
        ]
      : []),
    ...orgs.map((o) => ({
      id: o.id,
      imageUrl: o.logoUrl || undefined,
      isActive: !isAllSelected && o.id === activeOrgId,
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
            {isAllSelected ? (
              <span
                aria-hidden
                className="flex size-5 shrink-0 items-center justify-center rounded bg-muted text-muted-foreground"
              >
                <Layers className="size-3.5" />
              </span>
            ) : (
              <BrandAvatar
                alt={displayLabel}
                name={displayLabel}
                size="xs"
                src={activeOrg?.logoUrl}
              />
            )}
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
                  onAction: openCreateDialog,
                },
              ]
            : []
        }
      />

      {hasRequestedCreate && (
        <LazyCreateOrganizationDialog
          getOrgsService={getOrgsService}
          isOpen={isCreateOpen}
          onOpenChange={setIsCreateOpen}
        />
      )}
    </>
  );
}
