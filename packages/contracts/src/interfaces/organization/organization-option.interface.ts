export interface OrganizationOptionBrand {
  id: string;
  label: string;
}

/** A brand as the organization list carries it, ready to show and to open. */
export interface OrganizationOptionListedBrand extends OrganizationOptionBrand {
  /** Newest brand logo, absolute CDN URL. */
  logoUrl: string | null;
  slug: string;
}

export interface OrganizationOption {
  brand: OrganizationOptionBrand | null;
  /** Every brand of the organization the caller can work in, oldest first. */
  brands: OrganizationOptionListedBrand[];
  id: string;
  isActive: boolean;
  isOwner: boolean;
  label: string;
  /** Uploaded organization logo, absolute CDN URL. */
  logoUrl: string | null;
  slug: string;
}
