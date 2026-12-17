import { AGENT_CREDIT_COSTS } from '@api/services/agent-orchestrator/constants/agent-credit-costs.constant';
import {
  getMediaTransformOperation,
  isFreeMediaTransformOperation,
} from '@genfeedai/actions';

const UNQUOTED_PAID_AGENT_TOOLS = new Set<string>([
  'generate',
  'generate_as_identity',
  'transform_media',
  'generate_ad_pack',
  'enhance_prompt',
  'execute_workflow',
]);

export function agentToolCreditEstimate(
  toolName: string,
  parameters: Record<string, unknown>,
): number | undefined {
  // Batch preparation enforces its authoritative quote against the remaining cap before reserving credits.
  if (toolName === 'generate_turbo_content') return 0;
  // Merging clips runs on the local files queue, and a digital twin trains in
  // the organization's own HeyGen account: neither is charged.
  if (
    isFreeMediaTransformOperation(
      getMediaTransformOperation(toolName, parameters),
    )
  )
    return 0;
  if (UNQUOTED_PAID_AGENT_TOOLS.has(toolName)) return undefined;
  if (
    toolName === 'generate_content' &&
    (parameters.longForm === true ||
      ['article', 'x-article'].includes(
        String(parameters.type ?? parameters.contentType ?? '')
          .trim()
          .toLowerCase(),
      ))
  )
    return undefined;
  return AGENT_CREDIT_COSTS[toolName];
}
