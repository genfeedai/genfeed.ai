export interface OrganizationOptionBrand {
  id: string;
  label: string;
}

export interface OrganizationOption {
  brand: OrganizationOptionBrand | null;
  /** Every brand of the organization the caller can work in, oldest first. */
  brands: OrganizationOptionBrand[];
  id: string;
  isActive: boolean;
  isOwner: boolean;
  label: string;
  /** Uploaded organization logo, absolute CDN URL. */
  logoUrl: string | null;
  slug: string;
}
