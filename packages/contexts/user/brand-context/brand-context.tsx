import type {
  ICredential,
  IFleetCapabilities,
  IOrganizationSetting,
} from '@genfeedai/contracts/interfaces';
import type { Brand } from '@genfeedai/models/organization/brand.model';
import { createContext, use } from 'react';

export interface BrandContextType {
  brands: Brand[];
  brandId: string;
  setBrandId: (id: string) => void;
  organizationId: string;
  setOrganizationId: (id: string) => void;
  selectedBrand: Brand | undefined;
  /**
   * The brand's channels and API logins. A Facebook login that shared no Page
   * is left out: it only reads ads, and the Ads pages take it from
   * `selectedBrand.credentials`.
   */
  credentials: ICredential[];
  credentialsError: Error | null;
  credentialsLoading: boolean;
  refreshBrands: () => Promise<void>;
  /**
   * True once `brands` reflects a settled authorization source (a hydrated
   * bootstrap payload, a completed fetch, or a session that cannot fetch).
   * Gate brand-authorization decisions on this — an empty `brands` array is
   * otherwise indistinguishable from "still loading".
   */
  isBrandScopeResolved: boolean;
  /** True when auth is loaded and brandId/organizationId are available */
  isReady: boolean;
  /** Organization settings - fetched once, shared across all components */
  settings: IOrganizationSetting | null;
  /** True when settings are being loaded */
  settingsLoading: boolean;
  /** Refresh organization settings */
  refreshSettings: (saved?: IOrganizationSetting) => Promise<void>;
  /** Brand-scoped fleet capability state */
  fleetCapabilities: IFleetCapabilities | null;
  fleetCapabilitiesLoading: boolean;
}

const DEFAULT_BRAND_CONTEXT: BrandContextType = {
  brandId: '',
  brands: [],
  credentials: [],
  credentialsError: null,
  credentialsLoading: false,
  fleetCapabilities: null,
  fleetCapabilitiesLoading: false,
  isBrandScopeResolved: false,
  isReady: false,
  organizationId: '',
  refreshBrands: async () => {
    /* noop */
  },
  refreshSettings: async () => {
    /* noop */
  },
  selectedBrand: undefined,
  setBrandId: () => {
    /* noop */
  },
  setOrganizationId: () => {
    /* noop */
  },
  settings: null,
  settingsLoading: false,
};

export interface BrandIdentityContextType {
  brandId: string;
  organizationId: string;
  selectedBrand: Brand | undefined;
  isReady: boolean;
  isBrandScopeResolved: boolean;
}

const DEFAULT_BRAND_IDENTITY_CONTEXT: BrandIdentityContextType = {
  brandId: '',
  isBrandScopeResolved: false,
  isReady: false,
  organizationId: '',
  selectedBrand: undefined,
};

/** Filled by `BrandProvider`; read it through the hooks below. */
export const BrandIdentityContext = createContext<
  BrandIdentityContextType | undefined
>(undefined);

/** Filled by `BrandProvider`; read it through the hooks below. */
export const BrandContext = createContext<BrandContextType | undefined>(
  undefined,
);

export function useBrand(): BrandContextType {
  return use(BrandContext) ?? DEFAULT_BRAND_CONTEXT;
}

/** Use when you only need the brand ID — won't re-render on unrelated brand state changes */
export function useBrandId(): string {
  return (use(BrandIdentityContext) ?? DEFAULT_BRAND_IDENTITY_CONTEXT).brandId;
}

/** Use when you only need the selected brand — won't re-render on unrelated brand state changes */
export function useSelectedBrand(): Brand | undefined {
  return (use(BrandIdentityContext) ?? DEFAULT_BRAND_IDENTITY_CONTEXT)
    .selectedBrand;
}
