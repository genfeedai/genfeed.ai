import type { ToolExecutionContext } from '@api/services/agent-orchestrator/tools/agent-tool-executor.service';
import { RouterPriority } from '@genfeedai/contracts';

/** "best quality", "highest-quality", "top quality", "max quality". */
const BEST_QUALITY_PATTERN =
  /\b(?:best|highest|top|max(?:imum)?)[\s-]+(?:possible\s+)?quality\b/i;

export function hasBestQualityIntent(
  operatorMessage: string | null | undefined,
): boolean {
  return operatorMessage ? BEST_QUALITY_PATTERN.test(operatorMessage) : false;
}

/**
 * The priority an Auto video from the Agent routes with. It matches Studio's
 * Auto: balanced, which starts from the length table in
 * `auto-video-default.util.ts`. A priority picked for this turn, a strategy's
 * own priority or a message asking for the best quality still wins; a named
 * model or resolution wins in the router itself. The saved
 * `Setting.generationPriority` is not read here: it defaults to QUALITY and no
 * screen sets it, so it would always skip that table.
 */
export function resolveAgentVideoPriority(
  ctx: Pick<
    ToolExecutionContext,
    | 'generationPriority'
    | 'generationSettings'
    | 'isBestQualityRequested'
    | 'strategyId'
  >,
): RouterPriority {
  if (ctx.generationSettings?.prioritize) {
    return ctx.generationSettings.prioritize;
  }
  if (ctx.strategyId && ctx.generationPriority) {
    return ctx.generationPriority;
  }
  return ctx.isBestQualityRequested
    ? RouterPriority.QUALITY
    : RouterPriority.BALANCED;
}
