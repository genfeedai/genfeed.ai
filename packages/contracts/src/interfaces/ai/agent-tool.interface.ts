import type { GenerationEnhancementStatus } from '../content/generation-harness.interface';
import type { AgentUiAction } from './agent-ui-action.interface';

export interface AgentToolResult {
  success: boolean;
  data?: Record<string, unknown> & GenerationEnhancementStatus;
  error?: string;
  creditsUsed: number;
  /**
   * True when the downstream generation endpoint bills the call itself
   * (dynamic amount). The orchestrator must not deduct its flat creditCost
   * again for these results.
   */
  isBillingDelegated?: boolean;
  /**
   * What the call set aside from the run's credit budget for a helper it
   * started. The helper charges it on its own run, so it is not `creditsUsed`.
   */
  allocatedCredits?: number;
  riskLevel?: 'low' | 'medium' | 'high';
  requiresConfirmation?: boolean;
  nextActions?: AgentUiAction[];
  approvalId?: string;
  approvalStatus?: 'pending' | 'approved' | 'declined';
  mutationPolicy?: 'approval-required' | 'direct';
}
