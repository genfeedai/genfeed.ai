'use client';

import { saveLastBrand } from '@genfeedai/contexts/providers/protected-bootstrap/last-brand-save';
import { useBrand } from '@genfeedai/contexts/user/brand-context/brand-context';
import {
  getBrandEntityId,
  getBrandOrganizationId,
  getBrandOrganizationSlug,
} from '@genfeedai/contexts/user/brand-context/brand-context.helpers';
import { useRoutedOrganization } from '@genfeedai/contexts/user/organization-context/organization-context';
import {
  carryModalParams,
  createOrganizationAppRoute,
} from '@genfeedai/contracts/constants';
import type { IBrand } from '@genfeedai/contracts/interfaces';
import { useAuthedService } from '@genfeedai/hooks/auth/use-authed-service/use-authed-service';
import { logger } from '@genfeedai/services/core/logger.service';
import { UsersService } from '@genfeedai/services/organization/users.service';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import { useResetOnChange } from '@hooks/utils/use-reset-on-change/use-reset-on-change';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useCallback, useRef, useState } from 'react';
import { resolveShellScope } from '@/components/shell/shell-scope';
import {
  getBrandSwitchHref,
  getCurrentBrandScopedPath,
  resolveOrganizationScopePath,
} from '@/lib/navigation/operator-shell';
import type { ScopeSwitcherProps } from '@/props/ui/scope-switcher.props';

const NO_BRANDS: IBrand[] = [];
const LOGO_REFRESH_MIN_INTERVAL_MS = 60_000;

/**
 * The organization's brands, the one in scope, and the ways to another or to
 * none. `isBrandless` is set where the page belongs to no brand.
 */
export function useBrandSwitch({
  brandSlug,
  orgSlug,
}: Pick<ScopeSwitcherProps, 'brandSlug' | 'orgSlug'>) {
  const pathname = usePathname() ?? '';
  const { push } = useRouter();
  // An open Settings or Connectors modal stays open across the switch.
  const searchString = useSearchParams()?.toString() ?? '';
  const getUsersService = useAuthedService((token: string) =>
    UsersService.getInstance(token),
  );
  const {
    brandId,
    brands,
    refreshBrands,
    selectedBrand,
    setBrandId,
    setOrganizationId,
  } = useBrand();
  // The brand list and selection still belong to the previous organization
  // until the switch settles, so they are withheld while it is under way.
  const { status: organizationStatus } = useRoutedOrganization();
  const lastLogoRefreshAtRef = useRef(0);
  // Route props are authoritative; only fall back to useOrgUrl when the shell
  // is rendered without route context.
  const { brandSlug: resolvedBrandSlug, orgSlug: resolvedOrgSlug } =
    useOrgUrl();
  const { effectiveOrgSlug, isOrganizationScopeRoute, visibleBrandId } =
    resolveShellScope({
      brandId,
      brandSlug,
      brands,
      orgSlug,
      resolvedBrandSlug,
      resolvedOrgSlug,
      selectedBrand,
    });
  // The chosen brand shows at once, before the route and the save request
  // settle. The real brand taking over (or any other change) ends the preview.
  const [pendingBrandId, setPendingBrandId] = useState<string | null>(null);
  useResetOnChange([visibleBrandId], () => setPendingBrandId(null));

  const [, routeScope, routePage] = pathname.split('/').filter(Boolean);
  const isBrandless =
    (routeScope === '~' && routePage === 'apps') ||
    organizationStatus === 'switching' ||
    (Boolean(effectiveOrgSlug) &&
      isOrganizationScopeRoute &&
      pathname.startsWith(`/${effectiveOrgSlug}/~/settings`));

  const selectBrand = useCallback(
    (nextBrandId: string) => {
      setPendingBrandId(nextBrandId);
      setBrandId(nextBrandId);

      const nextBrand = brands.find(
        (brand) => getBrandEntityId(brand) === nextBrandId,
      );
      const nextOrganizationId = getBrandOrganizationId(nextBrand);
      const nextOrgSlug =
        getBrandOrganizationSlug(nextBrand) || effectiveOrgSlug;

      if (nextOrganizationId) {
        setOrganizationId(nextOrganizationId);
      }

      if (nextOrgSlug && nextBrand?.slug) {
        // Stay on the surface (agent, studio, …) but drop a selected
        // conversation — that thread belongs to the previous brand.
        push(
          carryModalParams(
            getBrandSwitchHref({
              nextBrandSlug: nextBrand.slug,
              nextOrgSlug,
              pathname,
            }),
            searchString,
          ),
        );
      }

      // Saving the last brand never holds up the switch, and a failed save
      // leaves the switch in place.
      const url = `PATCH /brands/${nextBrandId}`;
      void saveLastBrand(nextBrandId, async (savedBrandId) => {
        const service = await getUsersService();
        return service.patchMeBrand(savedBrandId);
      }).then(
        () => logger.info(`${url} success`),
        (error: unknown) => logger.error(`${url} failed`, error),
      );
    },
    [
      brands,
      effectiveOrgSlug,
      getUsersService,
      pathname,
      push,
      searchString,
      setBrandId,
      setOrganizationId,
    ],
  );

  const clearBrand = useCallback(() => {
    setBrandId('');

    if (effectiveOrgSlug) {
      // Drop brand scope. Shared surfaces keep the same path under `~`;
      // brand-only settings (publishing, voice, …) fall back to org brands
      // instead of a 404 on /:org/~/settings/publishing.
      push(
        carryModalParams(
          createOrganizationAppRoute(
            effectiveOrgSlug,
            resolveOrganizationScopePath(getCurrentBrandScopedPath(pathname)),
          ),
          searchString,
        ),
      );
    }
  }, [effectiveOrgSlug, pathname, push, searchString, setBrandId]);

  // A logo that fails to load is usually an expired signed URL held in the
  // brand list. Re-fetch the list for fresh URLs, at most once a minute so a
  // logo that is broken for another reason cannot loop.
  const refreshLogos = useCallback(() => {
    const now = Date.now();
    if (now - lastLogoRefreshAtRef.current < LOGO_REFRESH_MIN_INTERVAL_MS) {
      return;
    }
    lastLogoRefreshAtRef.current = now;
    void refreshBrands();
  }, [refreshBrands]);

  const activeBrandId = pendingBrandId ?? visibleBrandId;

  return {
    activeBrand: isBrandless
      ? undefined
      : brands.find((brand) => brand.id === activeBrandId),
    brands: organizationStatus === 'switching' ? NO_BRANDS : brands,
    clearBrand,
    isBrandless,
    refreshLogos,
    selectBrand,
  };
}
