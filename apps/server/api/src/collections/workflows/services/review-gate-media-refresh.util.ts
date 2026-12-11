import { traced } from '@libs/tracing/traced';

const PRESIGNED_MARKER = 'X-Amz-Signature=';
const MAX_DEPTH = 6;

function collect(value: unknown, found: Set<string>, depth: number): void {
  if (typeof value === 'string') {
    if (value.includes(PRESIGNED_MARKER)) found.add(value);
    return;
  }
  if (depth >= MAX_DEPTH || !value || typeof value !== 'object') return;
  for (const item of Array.isArray(value) ? value : Object.values(value)) {
    collect(item, found, depth + 1);
  }
}

function replace(
  value: unknown,
  fresh: ReadonlyMap<string, string>,
  depth: number,
): unknown {
  if (typeof value === 'string') return fresh.get(value) ?? value;
  if (depth >= MAX_DEPTH || !value || typeof value !== 'object') return value;
  if (Array.isArray(value)) {
    return value.map((item) => replace(item, fresh, depth + 1));
  }
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [
      key,
      replace(item, fresh, depth + 1),
    ]),
  );
}

/**
 * A review can wait for hours while a presigned URL lives minutes. Before the
 * approved media is handed on, every presigned URL in it is signed again;
 * anything else in the value is left as it was.
 */
export const refreshReviewMediaUrls = traced(
  'refreshReviewMediaUrls',
  async (
    media: unknown,
    refresh: (urls: string[]) => Promise<string[]>,
  ): Promise<unknown> => {
    const found = new Set<string>();
    collect(media, found, 0);
    if (found.size === 0) return media;
    const urls = [...found];
    const signed = await refresh(urls);
    const fresh = new Map(
      urls.map((url, index) => [url, signed[index] ?? url]),
    );
    return replace(media, fresh, 0);
  },
);
