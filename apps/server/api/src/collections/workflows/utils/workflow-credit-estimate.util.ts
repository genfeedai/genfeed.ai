import type { WorkflowStepPricing } from '@api/collections/workflows/workflow-credit-estimate.interface';
import {
  GENFEED_ACTION_NODE_TYPE,
  getActionDefinition,
} from '@genfeedai/actions';
import {
  type ExecutableNode,
  isEngineNativeNodeType,
} from '@genfeedai/workflows/engine';

/** Steps priced by the same quote that funds a run. */
const QUOTED_ACTION_IDS = new Set(['imageGen', 'motionControl', 'videoGen']);
const FREE_ACTION_CATEGORIES = new Set([
  'composition',
  'input',
  'output',
  'processing',
]);

/**
 * How a step is priced before a run: `0` is known to be free, `'quoted'` has a
 * price from the funding quote, and `null` has no price that can be promised.
 * AI and automation steps can spend credits even when the catalog lists 0.
 */
export function resolveWorkflowStepPricing(
  node: ExecutableNode,
): WorkflowStepPricing {
  if (isEngineNativeNodeType(node.type)) {
    return { nodeType: node.type, pricing: 0 };
  }
  const action =
    node.type === GENFEED_ACTION_NODE_TYPE &&
    typeof node.config.actionId === 'string'
      ? getActionDefinition(node.config.actionId)
      : undefined;
  if (!action) {
    return { nodeType: node.type, pricing: null };
  }
  if (QUOTED_ACTION_IDS.has(action.id)) {
    return { nodeType: action.id, pricing: 'quoted' };
  }

  const isFree =
    action.credits.mode === 'fixed' &&
    action.credits.amount === 0 &&
    action.completionMode !== 'provider-callback' &&
    action.workflowCategory !== undefined &&
    FREE_ACTION_CATEGORIES.has(action.workflowCategory);
  return { nodeType: action.id, pricing: isFree ? 0 : null };
}
