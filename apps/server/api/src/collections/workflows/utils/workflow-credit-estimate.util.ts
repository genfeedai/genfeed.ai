import { readClipChainReservationHold } from '@api/collections/videos/services/video-generation-credits.service';
import {
  fixedStepCredits,
  isFixedPriceStep,
} from '@api/collections/workflows/utils/workflow-fixed-price-step.util';
import type { WorkflowStepPricing } from '@api/collections/workflows/workflow-credit-estimate.interface';
import {
  GENFEED_ACTION_NODE_TYPE,
  getActionDefinition,
} from '@genfeedai/actions';
import {
  CLIP_CHAIN_STEP_CREDIT_COSTS,
  type ExecutableNode,
  type ExecutableWorkflow,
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
/** AI and automation steps that never charge the balance. */
const UNCHARGED_ACTION_IDS = new Set([
  'brandCover',
  'cinematicColorGrade',
  'colorGrade',
  'effect-captions',
  'filmGrain',
  'hookGenerator',
  'lensEffects',
  'llm',
  'localizeSpeech',
  'postReply',
  'process-resize',
  'process-transform',
  'separateDialogue',
  'seoRewrite',
  'seoScore',
  'socialRead',
  'soundOverlay',
  'trendHashtagInspiration',
  'trendSoundInspiration',
  'trendVideoInspiration',
  'videoFrameExtract',
  'videoQa',
  'videoStitch',
  'voiceChange',
]);

/** The step prices a workflow carries itself: those of a held clip-chain run. */
export function resolveWorkflowCreditCosts(
  metadata: unknown,
): ExecutableWorkflow['creditCosts'] {
  return readClipChainReservationHold(metadata)
    ? CLIP_CHAIN_STEP_CREDIT_COSTS
    : undefined;
}

/**
 * How a step is priced before a run: `0` is known to be free, `'quoted'` has a
 * price from the funding quote, `'speech'` is priced by its text length, and
 * `null` has no price that can be promised.
 * An AI or automation step the catalog lists at 0 is only free when it is known
 * to never charge; the others can still spend credits.
 */
export function resolveWorkflowStepPricing(
  node: ExecutableNode,
  creditCosts?: ExecutableWorkflow['creditCosts'],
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
  // Speech is always priced by its text length, whatever the workflow lists.
  if (action.id === 'textToSpeech') {
    return { nodeType: action.id, pricing: 'speech' };
  }
  const workflowPrice = creditCosts?.[action.id];
  if (workflowPrice !== undefined) {
    return { nodeType: action.id, pricing: workflowPrice };
  }
  if (QUOTED_ACTION_IDS.has(action.id)) {
    return { nodeType: action.id, pricing: 'quoted' };
  }
  if (isFixedPriceStep(action.id)) {
    return { nodeType: action.id, pricing: fixedStepCredits(action.id) };
  }
  if (UNCHARGED_ACTION_IDS.has(action.id)) {
    return { nodeType: action.id, pricing: 0 };
  }

  const isFree =
    action.credits.mode === 'fixed' &&
    action.credits.amount === 0 &&
    action.completionMode !== 'provider-callback' &&
    action.workflowCategory !== undefined &&
    FREE_ACTION_CATEGORIES.has(action.workflowCategory);
  return { nodeType: action.id, pricing: isFree ? 0 : null };
}
