import { IS_YOUTUBE_APP_ONLY } from '@genfeedai/contracts';

const YOUTUBE_ONLY_PROPERTIES: ReadonlySet<string> = new Set(['quotaYoutube']);

/**
 * A listed schema without the choices that name YouTube, which is available
 * only in the Genfeed app. This changes what a client reads, not what a call
 * accepts: the API still answers a call that names YouTube with the reason.
 */
export function withoutYoutubeChoices<T>(schema: T): T {
  return IS_YOUTUBE_APP_ONLY ? (dropYoutubeChoices(schema) as T) : schema;
}

function dropYoutubeChoices(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(dropYoutubeChoices);
  if (value === null || typeof value !== 'object') return value;
  return Object.fromEntries(
    Object.entries(value)
      .filter(([key]) => !YOUTUBE_ONLY_PROPERTIES.has(key))
      .map(([key, item]) => [
        key,
        key === 'enum' && Array.isArray(item)
          ? item.filter((choice) => choice !== 'youtube')
          : dropYoutubeChoices(item),
      ]),
  );
}
