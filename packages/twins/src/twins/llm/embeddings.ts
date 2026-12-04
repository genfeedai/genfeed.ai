import { createHash } from 'node:crypto';

/** Dimension of the app's context embeddings (`CONTEXT_EMBEDDING_DIMENSION`). */
export const DEFAULT_EMBEDDING_DIMENSION = 1024;

const MAX_DIMENSION = 8192;

/**
 * A unit vector derived from the text, so the same text always gets the same
 * vector and similar-length different texts get different ones. It is not a
 * semantic embedding: it proves the plumbing, not retrieval quality.
 */
export function embed(
  text: string,
  model: string,
  dimension: number,
): number[] {
  const values: number[] = [];
  for (let block = 0; values.length < dimension; block += 1) {
    const digest = createHash('sha256')
      .update(`${model}\n${block}\n${text}`)
      .digest();
    for (const byte of digest) {
      if (values.length < dimension) {
        values.push(byte / 127.5 - 1);
      }
    }
  }
  const norm = Math.hypot(...values) || 1;
  return values.map((value) => Number((value / norm).toFixed(8)));
}

export interface EmbeddingRequest {
  input?: unknown;
  model?: unknown;
  dimensions?: unknown;
}

export function embeddingsResponse(request: EmbeddingRequest): {
  status: number;
  body: unknown;
} {
  const inputs =
    typeof request.input === 'string'
      ? [request.input]
      : Array.isArray(request.input) &&
          request.input.every((item) => typeof item === 'string')
        ? (request.input as string[])
        : undefined;
  if (inputs === undefined || inputs.length === 0) {
    return {
      body: {
        error: {
          code: 400,
          message: "'input' must be a string or an array of strings.",
        },
      },
      status: 400,
    };
  }
  const model =
    typeof request.model === 'string' ? request.model : 'twin/embedding';
  const dimension =
    typeof request.dimensions === 'number' &&
    Number.isInteger(request.dimensions) &&
    request.dimensions > 0 &&
    request.dimensions <= MAX_DIMENSION
      ? request.dimensions
      : DEFAULT_EMBEDDING_DIMENSION;
  const promptTokens = inputs.reduce(
    (total, text) => total + Math.ceil(text.length / 4),
    0,
  );
  return {
    body: {
      data: inputs.map((text, index) => ({
        embedding: embed(text, model, dimension),
        index,
        object: 'embedding',
      })),
      model,
      object: 'list',
      usage: { prompt_tokens: promptTokens, total_tokens: promptTokens },
    },
    status: 200,
  };
}
