import type { youtube_v3 } from '@googleapis/youtube';
import { traced } from '@libs/tracing/traced';

/**
 * Builds a YouTube Data API client. The SDK loads here, on the first client, so
 * a process that never calls YouTube does not hold it in memory.
 */
export const createYoutubeClient = traced(
  'createYoutubeClient',
  async (options: youtube_v3.Options): Promise<youtube_v3.Youtube> => {
    const { youtube } = await import('@googleapis/youtube');
    return youtube(options);
  },
);

/** One client per owner, built on its first call. */
export function lazyYoutubeClient(
  options: youtube_v3.Options,
): () => Promise<youtube_v3.Youtube> {
  let client: Promise<youtube_v3.Youtube> | undefined;
  return () => {
    client ??= createYoutubeClient(options);
    return client;
  };
}
