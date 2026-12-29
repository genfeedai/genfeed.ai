import { SetMetadata } from '@nestjs/common';

export const UNCLAIMED_AGENT_ACCESS_KEY = 'unclaimedAgentAccess';

/**
 * Marks a route an agent may use in a workspace it opened itself, before a
 * person has claimed it (#6760). Every other route refuses that agent's key,
 * whatever its scopes; a marked route still checks them.
 */
export const UnclaimedAgentAccess = () =>
  SetMetadata(UNCLAIMED_AGENT_ACCESS_KEY, true);
