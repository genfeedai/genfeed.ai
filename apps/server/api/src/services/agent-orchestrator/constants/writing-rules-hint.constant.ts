import type { AgentToolResult } from '@genfeedai/contracts/interfaces';

/**
 * One line in the result of the brand reads that say how to load a brand's
 * writing rules. It sits in the tool result, not in a tool description, which
 * only says what a tool does.
 */
export const WRITING_RULES_HINT =
  "To write copy for this brand, first read its writing rules: call the brand context tool (get_context with action brand_context) with this brand's id, a contentType and a platform.";

/** Adds the hint to the result of a brand read that found at least one brand. */
export function withWritingRulesHint(result: AgentToolResult): AgentToolResult {
  const data = result.data;
  if (!result.success || typeof data !== 'object' || data === null) {
    return result;
  }
  const { brand, brands } = data as { brand?: unknown; brands?: unknown };
  const hasBrand =
    brand !== undefined || (Array.isArray(brands) && brands.length > 0);
  return hasBrand
    ? { ...result, data: { ...data, writingRulesHint: WRITING_RULES_HINT } }
    : result;
}
