import type { ModalEnum, QualityTier } from '@genfeedai/contracts';

/**
 * `plan`: a feature or quality tier needs a higher plan.
 * `credits`: the organization has no credits left for a credit-spending action.
 * `publishing`: the organization never paid, so it cannot schedule or publish.
 */
type UpgradePromptReason = 'plan' | 'credits' | 'publishing';

export interface ModalUpgradePromptProps {
  /** Persisted tier string; unknown or legacy values resolve to FREE. */
  currentTier?: string | null;
  lockedQualityTier?: QualityTier;
  reason?: UpgradePromptReason;
}

export interface PaymentPromptProps {
  body: string;
  buyLabel: string;
  heading: string;
  modalId: ModalEnum;
  plansLabel: string;
  title: string;
}
