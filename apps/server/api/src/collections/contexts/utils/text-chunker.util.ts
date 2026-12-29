const WHITESPACE_RUNS_PATTERN = /\s+/g;

export const DEFAULT_KNOWLEDGE_SOURCE_CHUNK_SIZE = 1000;
export const DEFAULT_KNOWLEDGE_SOURCE_CHUNK_OVERLAP = 200;
/**
 * The most chunks one source version may have. It covers the longest text a
 * source may hold (2,000,000 characters) at the default size and overlap.
 */
export const KNOWLEDGE_SOURCE_MAX_CHUNKS = 2_500;

export interface ChunkTextOptions {
  overlap?: number;
  size?: number;
}

function normalizeChunkText(text: string): string {
  return text.replace(WHITESPACE_RUNS_PATTERN, ' ').trim();
}

export function chunkText(
  text: string,
  options: ChunkTextOptions = {},
): string[] {
  const size = options.size ?? DEFAULT_KNOWLEDGE_SOURCE_CHUNK_SIZE;
  const overlap = options.overlap ?? DEFAULT_KNOWLEDGE_SOURCE_CHUNK_OVERLAP;

  if (size <= 0) {
    throw new Error('chunk size must be greater than 0');
  }
  if (overlap < 0 || overlap >= size) {
    throw new Error('chunk overlap must be >= 0 and smaller than chunk size');
  }

  const normalized = normalizeChunkText(text);
  if (!normalized) {
    return [];
  }

  if (normalized.length <= size) {
    return [normalized];
  }

  const chunks: string[] = [];
  let start = 0;

  while (start < normalized.length) {
    const end = Math.min(start + size, normalized.length);
    chunks.push(normalized.slice(start, end));
    if (end >= normalized.length) {
      break;
    }
    start = end - overlap;
  }

  return chunks;
}
