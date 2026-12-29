import sharp from 'sharp';

const SOURCE_TIMEOUT_MS = 15_000;
const MAX_SOURCE_BYTES = 30 * 1024 * 1024;
const WEBP_QUALITY = 78;
/** Largest decoded picture (width x height) this route opens, as in the API's `safeSharp`. */
const MAX_INPUT_PIXELS = 100_000_000;

/** The signed link is renewed on every read, the picture behind it is not. */
const RENDITION_CACHE_CONTROL =
  'public, max-age=86400, s-maxage=604800, stale-while-revalidate=86400';

/**
 * Fetches a stored picture and answers with a WebP no wider than `width` that
 * the CDN can keep. The caller has already checked that `url` is public and on
 * a media host.
 */
export async function webpRenditionResponse(
  url: string,
  width: number,
): Promise<Response> {
  const source = await fetch(url, {
    signal: AbortSignal.timeout(SOURCE_TIMEOUT_MS),
  });
  const contentType = source.headers.get('content-type') ?? '';
  const declaredSize = Number(source.headers.get('content-length') ?? 0);
  if (
    !source.ok ||
    !contentType.startsWith('image/') ||
    declaredSize > MAX_SOURCE_BYTES
  ) {
    return new Response('Image unavailable\n', {
      headers: { 'Cache-Control': 'no-store' },
      status: 502,
    });
  }

  const original = Buffer.from(await source.arrayBuffer());
  if (original.byteLength > MAX_SOURCE_BYTES) {
    return new Response('Image unavailable\n', {
      headers: { 'Cache-Control': 'no-store' },
      status: 502,
    });
  }

  // An animated GIF would lose its motion in a resize, so it goes out as it is.
  if (contentType.startsWith('image/gif')) {
    return new Response(new Uint8Array(original), {
      headers: {
        'Cache-Control': RENDITION_CACHE_CONTROL,
        'Content-Type': contentType,
      },
    });
  }

  let rendition: Buffer;
  try {
    rendition = await sharp(original, {
      failOn: 'error',
      limitInputPixels: MAX_INPUT_PIXELS,
    })
      .rotate()
      .resize({ width, withoutEnlargement: true })
      .webp({ quality: WEBP_QUALITY })
      .toBuffer();
  } catch {
    // A picture past the pixel limit, or one that does not decode, is
    // unavailable rather than a server error.
    return new Response('Image unavailable\n', {
      headers: { 'Cache-Control': 'no-store' },
      status: 502,
    });
  }

  return new Response(new Uint8Array(rendition), {
    headers: {
      'Cache-Control': RENDITION_CACHE_CONTROL,
      'Content-Type': 'image/webp',
    },
  });
}
