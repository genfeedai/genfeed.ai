'use client';

import { useBrandCreateModal } from '@genfeedai/contexts/providers/global-modals/global-modals.hooks';
import { getBrandOrganizationSlug } from '@genfeedai/contexts/user/brand-context/brand-context.helpers';
import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import {
  APP_ROUTES,
  CONNECTORS_MODAL_PARAM,
  createBrandAppRoute,
  createOrganizationAppRoute,
  creatorProfilePath,
  SETTINGS_MODAL_PARAM,
  withModalParam,
} from '@genfeedai/contracts/constants';
import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import type { SwitcherDropdownSection } from '@genfeedai/props/ui/menus/switcher-dropdown.props';
import { EnvironmentService } from '@genfeedai/services/core/environment.service';
import SwitcherDropdown from '@ui/menus/switcher-dropdown/SwitcherDropdown';
import { BrandAvatar } from '@ui/primitives/brand-avatar';
import { Button } from '@ui/primitives/button';
import {
  hoverConcealClassName,
  hoverRevealClassName,
} from '@ui/styles/hover-reveal';
import { SHELL_CHROME_FOCUS_CLASS } from '@ui-constants/shell-chrome.constant';
import {
  ChevronsUpDown,
  Plug,
  Plus,
  Settings,
  UserRound,
  X,
} from 'lucide-react';
import { usePathname } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { isPersonalSettingsPage } from '@/components/layouts/protected/app-protected-layout.settings-scope';
import { useSidebarClose } from '@/components/shell/app-sidebar/sidebar-close.context';
import { useSettingsModal } from '@/features/settings/modal/use-settings-modal';
import type { ScopeSwitcherProps } from '@/props/ui/scope-switcher.props';
import CreateOrganizationDialogs from './CreateOrganizationDialogs';
import { useBrandSwitch } from './use-brand-switch';
import { useCreateOrganization } from './use-create-organization';
import { useOrganizationSwitch } from './use-organization-switch';

const ORGANIZATIONS_SECTION_ID = 'organizations';
const BRANDS_SECTION_ID = 'brands';
/** From this many brands or organizations the menu gets a search field. */
const SEARCH_FROM_COUNT = 5;

const noop = (): void => undefined;

function ScopeSwitcherContent({
  brandSlug,
  orgSlug,
  variant,
}: Omit<ScopeSwitcherProps, 'isAdminChrome'>) {
  const translate = useTranslations('ui.scopeSwitcher');
  const [isOpen, setIsOpen] = useState(false);
  const { openBrandCreateModal } = useBrandCreateModal();
  const settingsModal = useSettingsModal();
  const closeSidebar = useSidebarClose();
  const {
    activeOrganization,
    isLoading,
    isSwitching,
    organizations,
    selectOrganization,
  } = useOrganizationSwitch();
  const { canCreate, create, dialogs } = useCreateOrganization({
    activeOrganization,
    isLoading,
    organizations,
  });
  const { activeBrand, brands, clearBrand, refreshLogos, selectBrand } =
    useBrandSwitch({ brandSlug, orgSlug });

  const organizationLabel =
    activeOrganization?.label ?? translate('organization');
  const brandLabel = activeBrand
    ? (activeBrand.label ?? translate('untitledBrand'))
    : undefined;
  const label = brandLabel ?? organizationLabel;
  const isRow = variant === 'row';
  const secondLine = brandLabel
    ? organizationLabel
    : brands.length > 0
      ? translate('allBrands')
      : undefined;

  const sections: SwitcherDropdownSection[] = [
    {
      actions: canCreate
        ? [
            {
              ariaLabel: translate('newOrganization'),
              icon: Plus,
              onAction: create,
            },
          ]
        : [],
      emptyMessage: translate('noOrganizations'),
      id: ORGANIZATIONS_SECTION_ID,
      isLoading,
      items: organizations.map((organization) => {
        const homeHref = createOrganizationAppRoute(
          organization.slug,
          APP_ROUTES.WORKSPACE.OVERVIEW,
        );
        return {
          id: organization.id,
          imageUrl: organization.logoUrl || undefined,
          isActive: organization.id === activeOrganization?.id,
          label: organization.label,
          trailingActions: [
            {
              ariaLabel: translate('openSettings', {
                name: organization.label,
              }),
              href: withModalParam(
                homeHref,
                SETTINGS_MODAL_PARAM,
                'organization/general',
              ),
              icon: Settings,
              onAction: noop,
            },
            {
              ariaLabel: translate('openConnectors', {
                name: organization.label,
              }),
              href: withModalParam(homeHref, CONNECTORS_MODAL_PARAM, 'agents'),
              icon: Plug,
              onAction: noop,
            },
          ],
        };
      }),
      label: translate('organization'),
    },
  ];

  if (brands.length > 0) {
    sections.push({
      actions: [
        {
          ariaLabel: translate('newBrand'),
          icon: Plus,
          onAction: () => openBrandCreateModal(),
        },
        {
          ariaLabel: translate('manageBrands'),
          icon: Settings,
          onAction: () => {
            settingsModal.open('organization/brands');
            closeSidebar?.();
          },
        },
      ],
      id: BRANDS_SECTION_ID,
      items: brands.map((brand) => {
        const name = brand.label ?? translate('untitledBrand');
        const brandOrgSlug = getBrandOrganizationSlug(brand);
        const homeHref =
          brandOrgSlug && brand.slug
            ? createBrandAppRoute(
                brandOrgSlug,
                brand.slug,
                APP_ROUTES.WORKSPACE.OVERVIEW,
              )
            : undefined;
        return {
          id: brand.id,
          imageUrl: brand.logoUrl || undefined,
          isActive: brand.id === activeBrand?.id,
          label: brand.isFleetEnabled ? `${name} · Fleet` : name,
          trailingActions: [
            ...(homeHref
              ? [
                  {
                    ariaLabel: translate('openSettings', { name }),
                    href: withModalParam(
                      homeHref,
                      SETTINGS_MODAL_PARAM,
                      'brand/profile',
                    ),
                    icon: Settings,
                    onAction: noop,
                  },
                  {
                    ariaLabel: translate('openConnectors', { name }),
                    href: withModalParam(
                      homeHref,
                      CONNECTORS_MODAL_PARAM,
                      'socials',
                    ),
                    icon: Plug,
                    onAction: noop,
                  },
                ]
              : []),
            ...(brand.slug
              ? [
                  {
                    ariaLabel: translate('openPublicProfile', { name }),
                    href: `${EnvironmentService.apps.website}${creatorProfilePath(brand.slug)}`,
                    icon: UserRound,
                    onAction: noop,
                    target: '_blank' as const,
                  },
                ]
              : []),
          ],
        };
      }),
      label: translate('brands'),
    });
  }

  return (
    <>
      <div
        className={cn(
          'group relative flex min-w-0 items-center overflow-hidden rounded-md hover:bg-foreground/5',
          isRow ? 'h-12 w-full' : 'h-8 max-w-52',
          isOpen && 'bg-foreground/5',
        )}
      >
        <SwitcherDropdown
          hasSearch={
            organizations.length >= SEARCH_FROM_COUNT ||
            brands.length >= SEARCH_FROM_COUNT
          }
          isDisabled={isSwitching}
          minWidth={264}
          onImageError={refreshLogos}
          onOpenChange={setIsOpen}
          onSelect={(id, sectionId) => {
            if (sectionId === ORGANIZATIONS_SECTION_ID) {
              void selectOrganization(id);
            } else {
              selectBrand(id);
            }
          }}
          renderTrigger={() => (
            <Button
              ariaLabel={translate('trigger', {
                scope: brandLabel
                  ? `${brandLabel}, ${organizationLabel}`
                  : organizationLabel,
              })}
              className={cn(
                'flex h-full min-w-0 flex-1 cursor-pointer items-center text-left',
                isRow ? 'gap-2.5 px-2.5' : 'gap-2 px-1.5',
                isSwitching && 'cursor-not-allowed opacity-50',
                SHELL_CHROME_FOCUS_CLASS,
              )}
              data-testid="scope-switcher-trigger"
              textTransform="none"
              title={
                brandLabel ? `${brandLabel} · ${organizationLabel}` : label
              }
              type="button"
              variant={ButtonVariant.UNSTYLED}
              withWrapper={false}
            >
              <BrandAvatar
                alt=""
                name={label}
                onLoadingStatusChange={(status) => {
                  if (status === 'error') refreshLogos();
                }}
                size={isRow ? 'md' : 'xs'}
                src={
                  activeBrand
                    ? activeBrand.logoUrl
                    : activeOrganization?.logoUrl
                }
              />
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="truncate text-sm font-semibold leading-5 text-foreground">
                  {label}
                </span>
                {isRow && secondLine ? (
                  <span className="truncate text-xs leading-4 text-muted-foreground">
                    {secondLine}
                  </span>
                ) : null}
              </span>
              <ChevronsUpDown
                aria-hidden="true"
                className={cn(
                  'size-3.5 shrink-0 text-muted-foreground',
                  // The clear button takes its place.
                  activeBrand && cn(hoverConcealClassName(), 'opacity-100'),
                )}
              />
            </Button>
          )}
          searchPlaceholder={translate('search')}
          sections={sections}
        />
        {activeBrand ? (
          <Button
            ariaLabel={translate('clearBrand')}
            className={cn(
              'shrink-0',
              // Over the chevron with a pointer; beside it on touch.
              '[@media(hover:hover)]:absolute [@media(hover:hover)]:right-0.5',
              isRow && '[@media(hover:hover)]:right-1.5',
              hoverRevealClassName(),
            )}
            data-testid="clear-brand-selection"
            icon={<X aria-hidden="true" className="size-3.5" />}
            isDisabled={isSwitching}
            onClick={clearBrand}
            size={ButtonSize.MICRO}
            title={translate('clearBrand')}
            type="button"
            variant={ButtonVariant.GHOST}
            withWrapper={false}
          />
        ) : null}
      </div>
      <CreateOrganizationDialogs {...dialogs} />
    </>
  );
}

/**
 * Where the member works: one control for the brand and its organization, one
 * menu for both. It starts the open menu, and moves to the top bar on phones
 * and while the menu is closed. Your own settings and Admin belong to no
 * organization or brand, so it goes away there.
 */
export default function ScopeSwitcher({
  isAdminChrome = false,
  ...props
}: ScopeSwitcherProps) {
  const pathname = usePathname();
  if (isAdminChrome || isPersonalSettingsPage(pathname)) {
    return null;
  }

  const content = <ScopeSwitcherContent {...props} />;
  return props.variant === 'row' ? (
    <div className="shrink-0 px-1.5" data-testid="sidebar-scope-switcher">
      {content}
    </div>
  ) : (
    content
  );
}
