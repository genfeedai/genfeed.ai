import {
  getRequiredAdsEditScopes,
  getRequiredAdsScopes,
} from '@genfeedai/contracts/constants';
import type {
  AdsCapability,
  AdsCapabilityInput,
} from '@genfeedai/contracts/interfaces';
import { resolveScopeCapability } from './scope-capability.helper';

/**
 * Derives whether a credential's stored grant can read its ad accounts.
 *
 * Returns `undefined` for platforms with no ads scope requirement, so callers
 * never ask an account without ads to reconnect for them.
 */
export function resolveAdsCapability(
  input: AdsCapabilityInput,
): AdsCapability | undefined {
  return resolveScopeCapability(getRequiredAdsScopes(input.platform), input);
}

/** Derives whether a credential's stored grant can change those ads. */
export function resolveAdsEditCapability(
  input: AdsCapabilityInput,
): AdsCapability | undefined {
  return resolveScopeCapability(
    getRequiredAdsEditScopes(input.platform),
    input,
  );
}
