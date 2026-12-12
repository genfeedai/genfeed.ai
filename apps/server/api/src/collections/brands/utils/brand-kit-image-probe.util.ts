import { safeFetch } from '@libs/security/destination-guard';
import { traced } from '@libs/tracing/traced';

const PROBE_TIMEOUT_MS = 8_000;
const IMAGE_EXTENSIONS = ['.gif', '.jpeg', '.jpg', '.png', '.svg', '.webp'];
/**
 * The types the files service stores as images. It reads the type from the same
 * response header, so the probe accepts only what it will also see.
 */
const PROBED_IMAGE_TYPES = new Map([
  ['image/gif', 'image/gif'],
  ['image/jpeg', 'image/jpeg'],
  ['image/jpg', 'image/jpeg'],
  ['image/png', 'image/png'],
  ['image/svg+xml', 'image/svg+xml'],
  ['image/webp', 'image/webp'],
]);

type ProbeFetch = (url: string, init: RequestInit) => Promise<Response>;

/**
 * True when a candidate names no image type at all: no MIME type and no
 * recognised file extension. Generated image routes (an Open Graph image, a
 * Next.js icon) look like this, and the scan cannot label them.
 */
export function isUntypedImageUrl(candidate: {
  mimeType?: string;
  sourceUrl?: string;
  url?: string;
}): boolean {
  if (candidate.mimeType?.trim()) return false;
  const rawUrl = candidate.url ?? candidate.sourceUrl;
  if (!rawUrl) return false;
  try {
    const pathname = new URL(rawUrl).pathname.toLowerCase();
    return !IMAGE_EXTENSIONS.some((extension) => pathname.endsWith(extension));
  } catch {
    return false;
  }
}

/**
 * The image MIME type of a URL that names none, read from the response's
 * Content-Type, which is also what the files service stores. Every hop goes
 * through the SSRF guard and the body is never read. Undefined when the URL is
 * not served as a supported image or cannot be reached, so the import still
 * refuses it.
 */
export const probeImageMimeType = traced(
  'probeImageMimeType',
  async (
    url: string,
    fetchImpl: ProbeFetch = safeFetch,
  ): Promise<string | undefined> => {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS);
    try {
      // Same request as the files service download, with no Accept header, so
      // content negotiation cannot serve the probe a different type.
      const response = await fetchImpl(url, {
        method: 'GET',
        signal: controller.signal,
      });
      void response.body?.cancel().catch(() => undefined);
      if (!response.ok) return undefined;
      const declared = response.headers
        .get('content-type')
        ?.split(';')[0]
        ?.trim()
        .toLowerCase();
      return declared ? PROBED_IMAGE_TYPES.get(declared) : undefined;
    } catch {
      return undefined;
    } finally {
      clearTimeout(timeout);
    }
  },
);
