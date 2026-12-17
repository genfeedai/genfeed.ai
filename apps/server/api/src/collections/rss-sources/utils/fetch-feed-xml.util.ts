import { safeFetch } from '@libs/security/destination-guard';
import { traced } from '@libs/tracing/traced';

const DEFAULT_TIMEOUT_MS = 15_000;
const MAX_FEED_BYTES = 5 * 1024 * 1024;

async function readBoundedText(
  response: Response,
  maxBytes: number,
): Promise<string> {
  const reader = response.body?.getReader();
  if (!reader) {
    return '';
  }

  const decoder = new TextDecoder();
  let received = 0;
  let text = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) {
      return text + decoder.decode();
    }
    received += value.byteLength;
    if (received > maxBytes) {
      await reader.cancel();
      throw new Error('Feed exceeds the 5 MB size limit.');
    }
    text += decoder.decode(value, { stream: true });
  }
}

export const fetchFeedXml = traced(
  'fetchFeedXml',
  async (
    feedUrl: string,
    timeoutMs: number = DEFAULT_TIMEOUT_MS,
  ): Promise<string> => {
    const response = await safeFetch(feedUrl, {
      headers: {
        Accept:
          'application/rss+xml, application/atom+xml, application/xml, text/xml',
      },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error(`Feed request failed with status ${response.status}.`);
    }
    return readBoundedText(response, MAX_FEED_BYTES);
  },
);
