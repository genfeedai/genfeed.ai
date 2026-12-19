import { getActionDefinition } from '@genfeedai/actions';

/**
 * Steps that charge their catalog price themselves. The estimate and the charge
 * both read this list, so the price shown is the price charged.
 */
const FIXED_PRICE_STEP_IDS = [
  'iterativeSeoRefine',
  'reframe',
  'talkingHeadScript',
  'textToSpeech',
] as const;

export type FixedPriceStepId = (typeof FIXED_PRICE_STEP_IDS)[number];

export function isFixedPriceStep(
  actionId: string,
): actionId is FixedPriceStepId {
  return FIXED_PRICE_STEP_IDS.some((id) => id === actionId);
}

export function fixedStepCredits(actionId: FixedPriceStepId): number {
  const policy = getActionDefinition(actionId)?.credits;
  if (policy?.mode !== 'fixed' || policy.amount <= 0) {
    throw new Error(`Pricing is unavailable for ${actionId}.`);
  }
  return policy.amount;
}
