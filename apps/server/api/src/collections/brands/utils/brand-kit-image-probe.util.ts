import { detectRasterImageMimeType } from '@api/collections/brands/utils/raster-image-mime.util';
import { safeFetch } from '@libs/security/destination-guard';
import { traced } from '@libs/tracing/traced';

const PROBE_TIMEOUT_MS = 8_000;
const PROBE_MAX_BYTES = 16;
const IMAGE_EXTENSIONS = ['.gif', '.jpeg', '.jpg', '.png', '.svg', '.webp'];
const SVG_MIME_TYPE = 'image/svg+xml';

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

async function readLeadingBytes(response: Response): Promise<Uint8Array> {
  const reader = response.body?.getReader();
  if (!reader) return new Uint8Array();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (total < PROBE_MAX_BYTES) {
    const { done, value } = await reader.read();
    if (done || !value) break;
    chunks.push(value);
    total += value.byteLength;
  }
  void reader.cancel().catch(() => undefined);
  return Buffer.concat(chunks).subarray(0, PROBE_MAX_BYTES);
}

/**
 * The image MIME type of a URL that names none, read from the response: the
 * file signature for raster images, the Content-Type header for SVG. Every hop
 * goes through the SSRF guard. Undefined when the URL is not a supported image
 * or cannot be reached, so the import still refuses it.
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
      const response = await fetchImpl(url, {
        headers: { Accept: 'image/*', Range: `bytes=0-${PROBE_MAX_BYTES - 1}` },
        method: 'GET',
        signal: controller.signal,
      });
      if (!response.ok) {
        void response.body?.cancel().catch(() => undefined);
        return undefined;
      }
      const declared = response.headers
        .get('content-type')
        ?.split(';')[0]
        ?.trim()
        .toLowerCase();
      if (declared === SVG_MIME_TYPE) {
        void response.body?.cancel().catch(() => undefined);
        return SVG_MIME_TYPE;
      }
      return detectRasterImageMimeType(await readLeadingBytes(response));
    } catch {
      return undefined;
    } finally {
      clearTimeout(timeout);
    }
  },
);
