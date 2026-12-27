'use client';

import { useBrand } from '@contexts/user/brand-context/brand-context';
import { getBrandOrganizationId } from '@genfeedai/contexts/user/brand-context/brand-context.helpers';
import type { SettingsModalScope } from '@genfeedai/contracts/constants';
import { useAuthUser } from '@genfeedai/hooks/auth/use-auth-user/use-auth-user';
import { useOrgUrl } from '@genfeedai/hooks/navigation/use-org-url';
import type { SwitcherDropdownItem } from '@genfeedai/props/ui/menus/switcher-dropdown.props';
import { useResetOnChange } from '@hooks/utils/use-reset-on-change/use-reset-on-change';
import { Layers } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { useBrandSwitch } from '@/components/menus/scope-switcher/use-brand-switch';
import { useOrganizationSwitch } from '@/components/menus/scope-switcher/use-organization-switch';
import { useModalOrganizationScope } from '@/components/shell/modal-organization-scope.context';

/** The entry that edits every organization at once. */
const ALL_ORGANIZATIONS_ID = '__all_organizations__';

export interface SettingsScopeContext {
  caption: string;
  imageUrl?: string | null;
  /** True from the choice until the app is on it: no page shows meanwhile. */
  isSwitching: boolean;
  label: string;
  /** Set while there is another organization or brand to go to. */
  switcher?: {
    ariaLabel: string;
    items: SwitcherDropdownItem[];
    onImageError?: () => void;
    onSelect: (id: string) => void;
    searchPlaceholder: string;
  };
}

/**
 * What the Settings window is about, and the way to another: the member's
 * organizations, or the brands of this organization they can open. Choosing one
 * moves the app there, and the window stays open on the same page.
 */
export function useSettingsScope(
  scope: SettingsModalScope,
): SettingsScopeContext {
  const translate = useTranslations('common.appRail');
  const translateScope = useTranslations('common.settings.scope');
  const translateMultiOrg = useTranslations('common.settings.multiOrg');
  const { brandSlug, orgSlug } = useOrgUrl();
  const { selectedBrand } = useBrand();
  const { user } = useAuthUser();
  const { canUseAllOrganizations, isAllOrganizations, setAllOrganizations } =
    useModalOrganizationScope();
  const organization = useOrganizationSwitch();
  const { activeOrganization, organizations } = organization;
  const brand = useBrandSwitch({ brandSlug, orgSlug });
  // The choice shows at once and its address follows. Until then a page would
  // belong to neither the old scope nor the new one.
  const [isMoving, setIsMoving] = useState(false);
  useResetOnChange([brandSlug, orgSlug], () => setIsMoving(false));
  const isSwitching = isMoving || organization.isSwitching;

  if (scope === 'personal') {
    return {
      caption: translate('accountSettings'),
      imageUrl: user?.imageUrl,
      isSwitching: false,
      label: user?.fullName?.trim() || translate('account'),
    };
  }

  if (scope === 'brand') {
    const activeBrand = brand.activeBrand ?? selectedBrand;
    const label = activeBrand?.label ?? translate('brandSettings');
    const brands = activeOrganization
      ? brand.brands.filter(
          (item) => getBrandOrganizationId(item) === activeOrganization.id,
        )
      : brand.brands;

    return {
      caption: translate('brandSettings'),
      imageUrl: activeBrand?.logoUrl,
      isSwitching,
      label,
      switcher:
        brands.length > 1
          ? {
              ariaLabel: translateScope('switchBrand', { name: label }),
              items: brands.map((item) => ({
                id: item.id,
                imageUrl: item.logoUrl || undefined,
                isActive: item.id === activeBrand?.id,
                label: item.label ?? item.slug ?? item.id,
              })),
              onImageError: brand.refreshLogos,
              onSelect: (id) => {
                // A brand without a slug has no address for the app to go to.
                setIsMoving(
                  brands.some((item) => item.id === id && Boolean(item.slug)),
                );
                brand.selectBrand(id);
              },
              searchPlaceholder: translateScope('searchBrands'),
            }
          : undefined,
    };
  }

  const allLabel = translateMultiOrg('allOrganizationsLabel', {
    count: organizations.length,
  });
  const label = isAllOrganizations
    ? allLabel
    : (activeOrganization?.label ?? translate('organizationSettings'));

  return {
    caption: translate('organizationSettings'),
    imageUrl: isAllOrganizations ? undefined : activeOrganization?.logoUrl,
    isSwitching,
    label,
    switcher:
      organizations.length > 1
        ? {
            ariaLabel: translateScope('switchOrganization', { name: label }),
            items: [
              ...(canUseAllOrganizations
                ? [
                    {
                      icon: Layers,
                      id: ALL_ORGANIZATIONS_ID,
                      isActive: isAllOrganizations,
                      isPinned: true,
                      label: allLabel,
                    },
                  ]
                : []),
              ...organizations.map((item) => ({
                id: item.id,
                imageUrl: item.logoUrl || undefined,
                isActive:
                  !isAllOrganizations && item.id === activeOrganization?.id,
                label: item.label,
              })),
            ],
            onSelect: (id) => {
              setAllOrganizations(id === ALL_ORGANIZATIONS_ID);
              if (id !== ALL_ORGANIZATIONS_ID) {
                setIsMoving(true);
                void organization
                  .selectOrganization(id)
                  .then((isOnItsWay) => setIsMoving(isOnItsWay));
              }
            },
            searchPlaceholder: translateScope('searchOrganizations'),
          }
        : undefined,
  };
}
