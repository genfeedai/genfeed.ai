import type { OrganizationModuleId } from '@genfeedai/contracts/constants';

/** One app card on Apps → Organization. */
export interface OrganizationModuleTileProps {
  moduleId: OrganizationModuleId;
  description: string;
  label: string;
  /** Whether the module's app is shown to the organization's members. */
  isShown: boolean;
  /** True when "All organizations" scope sees differing visibility across orgs. */
  isMixed?: boolean;
  isDisabled: boolean;
  /**
   * Cloud only: a paid module on an organization without a paid plan. The
   * app never appears in the rail then, so the tile offers the subscription
   * instead of a switch.
   */
  isSubscriptionRequired: boolean;
  /** Where the subscription upsell links; absent for members who cannot manage billing. */
  subscriptionHref?: string;
  /** Cloud only: the module needs a paid plan to start new work. */
  isPaid: boolean;
  onShownChange: (isShown: boolean) => void;
}
