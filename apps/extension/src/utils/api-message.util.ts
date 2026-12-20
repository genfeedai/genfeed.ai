import { isObjectLike } from '@genfeedai/utils/data/extract.util';

/** The reason an API error body gives, or the fallback when it gives none. */
export function readApiMessage(body: unknown, fallback: string): string {
  if (!isObjectLike(body)) return fallback;
  for (const key of ['detail', 'message', 'title'] as const) {
    const value = body[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
    if (Array.isArray(value)) {
      const first = value.find(
        (item): item is string =>
          typeof item === 'string' && item.trim() !== '',
      );
      if (first) return first.trim();
    }
  }
  return fallback;
}
