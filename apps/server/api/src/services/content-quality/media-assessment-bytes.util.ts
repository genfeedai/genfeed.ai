import { safeFetch } from '@libs/security/destination-guard';
import { traced } from '@libs/tracing/traced';

export const MEDIA_ASSESSMENT_MAX_BYTES = 12 * 1024 * 1024;

export const readAssessmentMedia = traced(
  'readAssessmentMedia',
  async (url: string): Promise<{ bytes: Buffer; mimeType: string }> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 30_000);
    try {
      const response = await safeFetch(url, {
        signal: controller.signal,
        redirect: 'follow',
      });
      const reader = response.body?.getReader();
      if (!response.ok || !reader) {
        void response.body?.cancel().catch(() => undefined);
        throw new Error('Assessment media unavailable');
      }
      const chunks: Buffer[] = [];
      let bytes = 0;
      const cancel = () => {
        void reader.cancel(controller.signal.reason).catch(() => undefined);
      };
      controller.signal.addEventListener('abort', cancel, { once: true });
      try {
        if (
          Number(response.headers.get('content-length')) >
          MEDIA_ASSESSMENT_MAX_BYTES
        )
          throw new Error('Assessment media exceeds 12 MB');
        while (true) {
          controller.signal.throwIfAborted();
          const part = await reader.read();
          controller.signal.throwIfAborted();
          if (part.done) break;
          bytes += part.value.byteLength;
          if (bytes > MEDIA_ASSESSMENT_MAX_BYTES)
            throw new Error('Assessment media exceeds 12 MB');
          chunks.push(Buffer.from(part.value));
        }
      } finally {
        controller.signal.removeEventListener('abort', cancel);
        await reader.cancel().catch(() => undefined);
        reader.releaseLock();
      }
      if (bytes === 0) throw new Error('Assessment media is empty');
      return {
        bytes: Buffer.concat(chunks),
        mimeType:
          response.headers
            .get('content-type')
            ?.split(';')[0]
            ?.trim()
            .toLowerCase() ?? '',
      };
    } finally {
      clearTimeout(timer);
    }
  },
);
