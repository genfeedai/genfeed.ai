import type { LayoutProps } from '@genfeedai/props/layout/layout.props';
import type { ProtectedBootstrapData } from '@genfeedai/props/layout/protected-bootstrap.props';
import { type PropsWithChildren, useMemo } from 'react';
import {
  BrandContext,
  type BrandContextType,
  BrandIdentityContext,
  type BrandIdentityContextType,
} from './brand-context';
import { useBrandProviderState } from './useBrandProviderState';

interface BrandProviderProps extends PropsWithChildren<LayoutProps> {
  initialBootstrap?: ProtectedBootstrapData | null;
}

/**
 * Loads the brands and organization settings. Apart from the context, so a page
 * that only reads the context does not load the services behind it.
 */
export function BrandProvider({
  children,
  initialBootstrap = null,
}: BrandProviderProps) {
  const state = useBrandProviderState({ initialBootstrap });

  const identityValue = useMemo<BrandIdentityContextType>(
    () => ({
      brandId: state.brandId,
      isBrandScopeResolved: state.isBrandScopeResolved,
      isReady: state.isReady,
      organizationId: state.organizationId,
      selectedBrand: state.selectedBrand,
    }),
    [
      state.brandId,
      state.isBrandScopeResolved,
      state.isReady,
      state.organizationId,
      state.selectedBrand,
    ],
  );

  const contextValue = useMemo<BrandContextType>(
    () => ({
      brandId: state.brandId,
      brands: state.brands,
      credentials: state.credentials,
      credentialsError: state.credentialsError,
      credentialsLoading: state.credentialsLoading,
      fleetCapabilities: state.fleetCapabilities,
      fleetCapabilitiesLoading: state.fleetCapabilitiesLoading,
      isBrandScopeResolved: state.isBrandScopeResolved,
      isReady: state.isReady,
      organizationId: state.organizationId,
      refreshBrands: state.refreshBrands,
      refreshSettings: state.refreshSettings,
      selectedBrand: state.selectedBrand,
      setBrandId: state.setBrandId,
      setOrganizationId: state.setOrganizationId,
      settings: state.settings,
      settingsLoading: state.settingsLoading,
    }),
    [
      state.brandId,
      state.brands,
      state.credentials,
      state.credentialsError,
      state.credentialsLoading,
      state.fleetCapabilities,
      state.fleetCapabilitiesLoading,
      state.isBrandScopeResolved,
      state.isReady,
      state.organizationId,
      state.refreshBrands,
      state.refreshSettings,
      state.selectedBrand,
      state.setBrandId,
      state.setOrganizationId,
      state.settings,
      state.settingsLoading,
    ],
  );

  return (
    <BrandIdentityContext.Provider value={identityValue}>
      <BrandContext.Provider value={contextValue}>
        {children}
      </BrandContext.Provider>
    </BrandIdentityContext.Provider>
  );
}
