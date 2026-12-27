import type { AgentStrategy } from '@genfeedai/services/automation/agent-strategies.service';

/** Switched on, but waiting for credits; it restarts by itself after a top-up. */
export function isPausedForLowCredits(
  strategy: Pick<AgentStrategy, 'isActive' | 'pauseReason'>,
): boolean {
  return strategy.isActive && strategy.pauseReason === 'insufficient_credits';
}

/** Switched off because its person lost its brand; somebody turns it back on. */
export function isPausedWithoutBrand(
  strategy: Pick<AgentStrategy, 'isActive' | 'pauseReason'>,
): boolean {
  return !strategy.isActive && strategy.pauseReason === 'brand_access_lost';
}
