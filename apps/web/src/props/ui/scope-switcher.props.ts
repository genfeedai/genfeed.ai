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
