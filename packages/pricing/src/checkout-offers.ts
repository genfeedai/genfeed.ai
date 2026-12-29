import { type CreditPackTier, PAYG_CREDIT_PACKS } from './plans-pricing';

/**
 * The first payment the onboarding offers: pay $5, get $10 of credits. It is
 * a PAYG checkout of 500 credits with 500 bonus credits, sold only to an
 * organization that never paid, once. It sits below the PAYG minimum on
 * purpose, so it is never one of the top-up presets.
 */
export const ONBOARDING_STARTER_OFFER = 'onboarding-starter';
export const ONBOARDING_STARTER_PACK: CreditPackTier = {
  bonus: 500,
  credits: 500,
  label: '$5',
};

/**
 * The same $5 first payment for a workspace an AI agent opened before any
 * person signed in. It grants only what was paid; the bonus waits for the
 * person's verified login.
 */
export const AGENT_SIGNUP_OFFER = 'agent-signup';
export type CheckoutOffer =
  | typeof ONBOARDING_STARTER_OFFER
  | typeof AGENT_SIGNUP_OFFER;

/**
 * The pack a PAYG checkout of `paidCredits` sells: the $5 start only with its
 * offer and its exact amount, otherwise the matching top-up preset, if any.
 */
export function resolvePaygCreditPack(
  paidCredits: number,
  offer?: string | null,
): CreditPackTier | undefined {
  return offer === ONBOARDING_STARTER_OFFER &&
    paidCredits === ONBOARDING_STARTER_PACK.credits
    ? ONBOARDING_STARTER_PACK
    : PAYG_CREDIT_PACKS.find((p) => p.credits === paidCredits);
}
