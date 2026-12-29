'use client';

import { useSearchParams } from 'next/navigation';
import AgentAuthClaimContent from './content';
import WorkspaceClaim, { WorkspaceClaimCancelled } from './workspace-claim';

/**
 * One page for both ways a person confirms an agent: Stripe Checkout returns
 * the payer with `session` or `payment=cancelled`, and an agent that asks for
 * access to an existing account sends `claim_attempt_token`.
 */
export default function ClaimSwitch() {
  const searchParams = useSearchParams();
  const sessionId = searchParams.get('session');

  if (sessionId) {
    return <WorkspaceClaim sessionId={sessionId} />;
  }
  if (searchParams.get('payment') === 'cancelled') {
    return <WorkspaceClaimCancelled />;
  }
  return <AgentAuthClaimContent />;
}
