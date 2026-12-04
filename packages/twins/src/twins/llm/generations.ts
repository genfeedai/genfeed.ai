/** What a generation costs the twin's account: one millionth of a dollar a token. */
export const COST_PER_TOKEN_USD = 0.000001;

const MAX_RECORDED_BODY = 512 * 1024;

export interface Generation {
  id: string;
  model: string;
  tokensPrompt: number;
  tokensCompletion: number;
}

function numberAt(value: unknown, key: string): number {
  if (value !== null && typeof value === 'object' && key in value) {
    const found = (value as Record<string, unknown>)[key];
    return typeof found === 'number' ? found : 0;
  }
  return 0;
}

function fromObject(value: unknown): Generation | undefined {
  if (value === null || typeof value !== 'object') {
    return undefined;
  }
  const record = value as Record<string, unknown>;
  if (typeof record.id !== 'string' || typeof record.model !== 'string') {
    return undefined;
  }
  const usage = record.usage;
  return {
    id: record.id,
    model: record.model,
    tokensCompletion:
      numberAt(usage, 'completion_tokens') || numberAt(usage, 'output_tokens'),
    tokensPrompt:
      numberAt(usage, 'prompt_tokens') || numberAt(usage, 'input_tokens'),
  };
}

/**
 * Reads the id, model and token counts from a chat response, unary JSON or an
 * event stream, so `GET /api/v1/generation?id=` can answer for it.
 */
export function readGeneration(
  contentType: string,
  text: string,
): Generation | undefined {
  if (text.length > MAX_RECORDED_BODY) {
    return undefined;
  }
  if (!contentType.includes('text/event-stream')) {
    try {
      return fromObject(JSON.parse(text));
    } catch {
      return undefined;
    }
  }
  let found: Generation | undefined;
  for (const line of text.split('\n')) {
    if (!line.startsWith('data:')) {
      continue;
    }
    try {
      const generation = fromObject(JSON.parse(line.slice(5).trim()));
      if (generation !== undefined) {
        found = {
          ...generation,
          tokensCompletion:
            generation.tokensCompletion || (found?.tokensCompletion ?? 0),
          tokensPrompt: generation.tokensPrompt || (found?.tokensPrompt ?? 0),
        };
      }
    } catch {
      // A frame that is not JSON, such as `[DONE]`, carries no generation.
    }
  }
  return found;
}

export function generationResponse(generation: Generation): unknown {
  return {
    data: {
      id: generation.id,
      is_byok: false,
      model: generation.model,
      native_tokens_completion: generation.tokensCompletion,
      native_tokens_prompt: generation.tokensPrompt,
      tokens_completion: generation.tokensCompletion,
      tokens_prompt: generation.tokensPrompt,
      total_cost:
        (generation.tokensPrompt + generation.tokensCompletion) *
        COST_PER_TOKEN_USD,
    },
  };
}
