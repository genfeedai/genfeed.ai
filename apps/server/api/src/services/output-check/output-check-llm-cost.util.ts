import type { OpenRouterMessage } from '@api/services/integrations/openrouter/dto/openrouter.dto';
import { UNIFIED_MODEL_CATALOG } from '@genfeedai/contracts/constants';

/** Low on purpose: fewer characters per token means a higher reserved cost. */
const CHARACTERS_PER_TOKEN = 2;
/** What the checking model usually needs, its reasoning included. */
const USUAL_CHARACTERS_PER_TOKEN = 4;
const USUAL_COMPLETION_TOKENS = 2_500;

interface LlmUsage {
  completion_tokens?: number;
  cost?: number;
  prompt_tokens?: number;
}

function costMicros(
  model: string,
  promptTokens: number,
  completionTokens: number,
): number | null {
  const entry = UNIFIED_MODEL_CATALOG.find(({ key }) => key === model);
  const prompt = entry?.inputCostPerMillionTokens;
  const completion = entry?.outputCostPerMillionTokens;
  if (!prompt || !completion) return null;
  return Math.ceil(promptTokens * prompt + completionTokens * completion);
}

/** The most one call can cost, or null for a model with no known price. */
export function maximumLlmCostMicros(
  model: string,
  messages: readonly OpenRouterMessage[],
  maxTokens: number,
): number | null {
  const characters = JSON.stringify(messages).length;
  return costMicros(
    model,
    Math.ceil(characters / CHARACTERS_PER_TOKEN),
    maxTokens,
  );
}

/** What a call usually costs, or null for a model with no known price. */
export function expectedLlmCostMicros(
  model: string,
  messages: readonly OpenRouterMessage[],
): number | null {
  return costMicros(
    model,
    Math.ceil(JSON.stringify(messages).length / USUAL_CHARACTERS_PER_TOKEN),
    USUAL_COMPLETION_TOKENS,
  );
}

/** What a finished call cost: the provider's own figure when it reports one. */
export function spentLlmCostMicros(
  model: string,
  usage: LlmUsage | undefined,
): number {
  if (typeof usage?.cost === 'number') return Math.ceil(usage.cost * 1_000_000);
  return (
    costMicros(
      model,
      usage?.prompt_tokens ?? 0,
      usage?.completion_tokens ?? 0,
    ) ?? 0
  );
}
