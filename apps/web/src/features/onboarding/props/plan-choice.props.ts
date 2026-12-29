import type { SubscriptionPriceTier } from '@genfeedai/pricing';

/** The first payment of an organization that never paid. */
export type PlanChoice = 'starter' | SubscriptionPriceTier;

export interface PlanChoiceOption {
  /** The label of the button that opens checkout for this choice. */
  cta: string;
  description: string;
  isUnavailable: boolean;
  price: string;
  title: string;
  value: PlanChoice;
}

export interface PlanChoiceTilesProps {
  choice: PlanChoice;
  onChoiceChange: (choice: PlanChoice) => void;
  options: readonly PlanChoiceOption[];
  /** The plan picked on the pricing page before signup, marked "Your pick". */
  pickedChoice?: PlanChoice;
}

export interface PlanCheckoutDetails {
  cancelUrl?: string;
  /** The organization the page named as the one being paid for. */
  organizationId?: string;
  successUrl: string;
}

export interface PlanChoiceScreenProps {
  /** The organization checkout will bill, named on the page. */
  organization?: { id: string; label: string };
}
