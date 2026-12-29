import type { RoutedOrganizationSummary } from '@genfeedai/contexts/user/organization-context/organization-membership-reads';

export interface ScopeSwitcherProps {
  brandSlug?: string;
  /** Admin has no organization or brand to switch. */
  isAdminChrome?: boolean;
  orgSlug?: string;
  /**
   * `row`: two lines, for the top of the menu. `compact`: one line, for the top
   * bar on phones and while the menu is closed.
   */
  variant: 'compact' | 'row';
}

export interface UseCreateOrganizationOptions {
  activeOrganization?: RoutedOrganizationSummary;
  isLoading: boolean;
  organizations: readonly RoutedOrganizationSummary[];
}

export interface CreateOrganizationDialogsProps {
  isMounted: boolean;
  isOpen: boolean;
  /** The link asked for the dialog, and this account cannot create one. */
  isRefused: boolean;
  onOpenChange: (isOpen: boolean) => void;
}

/** A brand row of the menu, from the loaded brands or the organization list. */
export interface ScopeSwitcherBrand {
  brandSlug?: string;
  /** Organization the brand's links open in. */
  homeOrgSlug?: string;
  id: string;
  label: string;
  logoUrl?: string | null;
  /** Added after the name in the list only. */
  suffix?: string;
}
