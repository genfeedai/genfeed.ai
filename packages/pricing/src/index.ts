/**
 * @genfeedai/pricing — Single source of truth for product billing in genfeed.ai.
 *
 * This package owns: provider costs, credit costs, plans, credit packs,
 * margins, and pricing configuration.
 *
 * To change a price, edit the files in this package:
 *   - provider-pricing.ts  — AI provider costs, model types, node-type sets, UI option arrays
 *   - plans-pricing.ts     — credit value, credit costs, website plans, credit packs
 *   - checkout-offers.ts   — first-payment offers and the pack a checkout sells
 *
 * Propagation is verified by:
 *   packages/pricing/src/provider-pricing.spec.ts
 *   packages/pricing/__tests__/plans-pricing.test.ts
 */

export * from './agent-chat-margin';
export * from './checkout-offers';
export * from './crun-provider-credits';
export * from './generation-credit-calculator';
export * from './lifetime-deal';
export * from './live-model-pricing';
export * from './margin-conversions';
export * from './model-billable-quote';
export * from './model-fix-prompt';
export * from './model-pricing-attention';
export * from './model-pricing-export';
export * from './plans-pricing';
export * from './provider-pricing';
export * from './provider-rate-margin';
export * from './public-credit-rates';
export * from './research-scan-limits';
export * from './reviewed-provider-pricing';
export * from './reviewed-rate-hash';
export * from './reviewed-rates';
export * from './studio-generation-cost';
export * from './tier-entitlements';
export * from './trained-model-pricing';
export * from './voyager';
export * from './x-post-credits';
