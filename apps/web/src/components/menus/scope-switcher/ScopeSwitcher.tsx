'use client';

import { useBrandCreateModal } from '@genfeedai/contexts/providers/global-modals/global-modals.hooks';
import {
  getBrandOrganizationId,
  getBrandOrganizationSlug,
} from '@genfeedai/contexts/user/brand-context/brand-context.helpers';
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
import type { IBrand } from '@genfeedai/contracts/interfaces';
import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import type {
  SwitcherDropdownItem,
  SwitcherDropdownSection,
  SwitcherDropdownTrailingAction,
} from '@genfeedai/props/ui/menus/switcher-dropdown.props';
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
  Layers,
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
import type {
  ScopeSwitcherBrand,
  ScopeSwitcherProps,
} from '@/props/ui/scope-switcher.props';
import CreateOrganizationDialogs from './CreateOrganizationDialogs';
import { useBrandSwitch } from './use-brand-switch';
import { useCreateOrganization } from './use-create-organization';
import { useOrganizationSwitch } from './use-organization-switch';

/** The row for an organization as a whole, among its brands. */
const allBrandsId = (organizationId: string) => `${organizationId}:all`;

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
  const {
    activeBrand,
    brands,
    clearBrand,
    isBrandless,
    refreshLogos,
    selectBrand,
  } = useBrandSwitch({ brandSlug, orgSlug });

  const organizationLabel =
    activeOrganization?.label ?? translate('organization');
  const brandLabel = activeBrand
    ? (activeBrand.label ?? translate('untitledBrand'))
    : undefined;
  const label = brandLabel ?? organizationLabel;
  const isRow = variant === 'row';
  const secondLine = brandLabel
    ? organizationLabel
    : brands.length > 0 && !isBrandless
      ? translate('allBrands')
      : undefined;

  const brandItem = ({
    brandSlug: slug,
    homeOrgSlug,
    id,
    label: name,
    logoUrl,
    suffix = '',
  }: ScopeSwitcherBrand): SwitcherDropdownItem => {
    const homeHref =
      homeOrgSlug && slug
        ? createBrandAppRoute(homeOrgSlug, slug, APP_ROUTES.WORKSPACE.OVERVIEW)
        : undefined;
    return {
      id,
      imageUrl: logoUrl || undefined,
      isActive: id === activeBrand?.id,
      label: `${name}${suffix}`,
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
        ...(slug
          ? [
              {
                ariaLabel: translate('openPublicProfile', { name }),
                href: `${EnvironmentService.apps.website}${creatorProfilePath(slug)}`,
                icon: UserRound,
                onAction: noop,
                target: '_blank' as const,
              },
            ]
          : []),
      ],
    };
  };
  const loadedBrandItem = (brand: IBrand) =>
    brandItem({
      brandSlug: brand.slug,
      homeOrgSlug: getBrandOrganizationSlug(brand),
      id: brand.id,
      label: brand.label ?? translate('untitledBrand'),
      logoUrl: brand.logoUrl,
      suffix: brand.isFleetEnabled ? ' · Fleet' : '',
    });
  const newBrand: SwitcherDropdownTrailingAction = {
    ariaLabel: translate('newBrand'),
    icon: Plus,
    onAction: () => openBrandCreateModal(),
  };
  const manageBrands: SwitcherDropdownTrailingAction = {
    ariaLabel: translate('manageBrands'),
    icon: Settings,
    onAction: () => {
      settingsModal.open('organization/brands');
      closeSidebar?.();
    },
  };

  const organizationItem = (
    organization: (typeof organizations)[number],
  ): SwitcherDropdownItem => {
    const isActive = organization.id === activeOrganization?.id;
    const homeHref = createOrganizationAppRoute(
      organization.slug,
      APP_ROUTES.WORKSPACE.OVERVIEW,
    );
    // The organization in use has its brands loaded, and they stay current when
    // one is added or renamed. The others come with the organization list.
    const brandItems = isActive
      ? brands
          .filter((brand) => getBrandOrganizationId(brand) === organization.id)
          .map(loadedBrandItem)
      : (organization.brands ?? []).map((brand) =>
          brandItem({
            brandSlug: brand.slug,
            homeOrgSlug: organization.slug,
            id: brand.id,
            label: brand.label,
            logoUrl: brand.logoUrl,
          }),
        );
    return {
      childActions: isActive ? [newBrand] : [],
      children: [
        {
          icon: Layers,
          id: allBrandsId(organization.id),
          isActive: isActive && !activeBrand,
          isPinned: true,
          label: translate('allBrands'),
          trailingActions: [
            isActive
              ? manageBrands
              : {
                  ...manageBrands,
                  href: withModalParam(
                    homeHref,
                    SETTINGS_MODAL_PARAM,
                    'organization/brands',
                  ),
                  onAction: noop,
                },
          ],
        },
        ...brandItems,
      ],
      id: organization.id,
      imageUrl: organization.logoUrl || undefined,
      isActive,
      label: organization.label,
      trailingActions: [
        {
          ariaLabel: translate('openSettings', { name: organization.label }),
          href: withModalParam(
            homeHref,
            SETTINGS_MODAL_PARAM,
            'organization/general',
          ),
          icon: Settings,
          onAction: noop,
        },
        {
          ariaLabel: translate('openConnectors', { name: organization.label }),
          href: withModalParam(homeHref, CONNECTORS_MODAL_PARAM, 'agents'),
          icon: Plug,
          onAction: noop,
        },
      ],
    };
  };

  // A self-hosted install without accounts has brands but no organization to
  // nest them under.
  const hasOnlyBrands =
    !isLoading && organizations.length === 0 && brands.length > 0;
  const sections: SwitcherDropdownSection[] = [
    hasOnlyBrands
      ? {
          actions: [newBrand, manageBrands],
          id: 'brands',
          items: brands.map(loadedBrandItem),
          label: translate('brands'),
        }
      : {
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
          id: 'organizations',
          isLoading,
          items: organizations.map(organizationItem),
          label: translate('organizations'),
        },
  ];

  const handleSelect = (id: string, organizationId?: string) => {
    const isAllBrands =
      organizationId !== undefined && id === allBrandsId(organizationId);
    if (!organizationId || organizationId === activeOrganization?.id) {
      if (isAllBrands) {
        clearBrand();
      } else {
        selectBrand(id);
      }
      return;
    }
    const brandSlug = organizations
      .find((organization) => organization.id === organizationId)
      ?.brands?.find((brand) => brand.id === id)?.slug;
    void selectOrganization(organizationId, brandSlug);
  };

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
          hasSearch
          isDisabled={isSwitching}
          minWidth={264}
          onImageError={refreshLogos}
          onOpenChange={setIsOpen}
          onSelect={(id, _sectionId, organizationId) =>
            handleSelect(id, organizationId)
          }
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
 * menu with the brands nested under their organizations. It starts the open menu, and moves to the top bar on phones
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
