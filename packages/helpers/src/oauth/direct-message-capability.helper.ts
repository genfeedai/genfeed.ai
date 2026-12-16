import { getRequiredDirectMessageScopes } from '@genfeedai/contracts/constants';
import type {
  DirectMessageCapability,
  DirectMessageCapabilityInput,
} from '@genfeedai/contracts/interfaces';
import { resolveScopeCapability } from './scope-capability.helper';

/**
 * Derives whether a credential's stored grant can read DMs.
 *
 * Returns `undefined` for platforms with no DM scope requirement, so callers
 * never show a DM prompt on an account that has no DM surface.
 */
export function resolveDirectMessageCapability(
  input: DirectMessageCapabilityInput,
): DirectMessageCapability | undefined {
  return resolveScopeCapability(
    getRequiredDirectMessageScopes(input.platform),
    input,
  );
}
