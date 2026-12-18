import { pickMediaGenerationOverrides } from '@api/services/agent-orchestrator/tools/agent-media-generation-overrides';
import { pickStructuredPromptDtoFields } from '@api/services/agent-orchestrator/tools/agent-media-structured-prompt.util';
import type { ToolExecutionContext } from '@api/services/agent-orchestrator/tools/agent-tool-executor.service';
import { RouterPriority } from '@genfeedai/contracts';
import {
  DEFAULT_AGENT_IMAGE_ASPECT_RATIO,
  resolveAgentGenerationDimensions,
} from '@genfeedai/contracts/constants';

/** The request an agent image call sends; no `model` means the router picks. */
export function buildImageGenerationBody(input: {
  ctx: ToolExecutionContext;
  model?: string;
  params: Record<string, unknown>;
  prompt: string;
  references: string[];
}): Record<string, unknown> {
  const dimensions = resolveAgentGenerationDimensions(
    input.ctx.generationSettings?.aspectRatio ||
      (input.params.aspectRatio as string) ||
      DEFAULT_AGENT_IMAGE_ASPECT_RATIO,
  );
  const rawRequestedOutputs =
    input.ctx.generationSettings?.outputs ?? input.params.outputs;
  const requestedOutputs =
    typeof rawRequestedOutputs === 'number' &&
    Number.isFinite(rawRequestedOutputs)
      ? Math.min(8, Math.max(1, Math.round(rawRequestedOutputs)))
      : undefined;
  const body: Record<string, unknown> = {
    height: dimensions.height,
    prompt: input.prompt,
    text: input.prompt,
    waitForCompletion: false,
    width: dimensions.width,
    ...(input.params.requestedSkillSlugs
      ? { requestedSkillSlugs: input.params.requestedSkillSlugs }
      : {}),
    ...pickMediaGenerationOverrides(input.params),
    ...pickStructuredPromptDtoFields('image', input.params),
    ...(requestedOutputs ? { outputs: requestedOutputs } : {}),
    ...(input.ctx.brandId ? { brandId: input.ctx.brandId } : {}),
    ...(input.ctx.runId ? { workflowExecutionId: input.ctx.runId } : {}),
    ...(input.ctx.sourceActionId
      ? { sourceActionId: input.ctx.sourceActionId }
      : {}),
    ...(input.ctx.strategyId ? { agentStrategyId: input.ctx.strategyId } : {}),
    ...(input.references.length > 0 ? { references: input.references } : {}),
  };
  const resolution =
    input.ctx.generationSettings?.resolution ?? input.params.resolution;
  const aspectRatio =
    input.ctx.generationSettings?.aspectRatio ?? input.params.aspectRatio;
  if (typeof resolution === 'string') body.resolution = resolution;
  if (typeof aspectRatio === 'string') body.aspectRatio = aspectRatio;
  if (input.params.transparentBackground === true)
    body.transparentBackground = true;
  if (input.params.brandLayer) body.brandLayer = input.params.brandLayer;
  if (input.model) {
    body.model = input.model;
  } else {
    body.autoSelectModel = true;
    body.prioritize = input.ctx.generationPriority || RouterPriority.QUALITY;
  }
  return body;
}
