import { isTrustedMediaSource } from './post-media-rendition';

/**
 * Kept for a minute only, well inside the 15 to 20 minutes a signed delivery
 * link lives.
 */
const REDIRECT_CACHE_CONTROL = 'public, max-age=60, s-maxage=60';

/**
 * Answers a permanent media address with a redirect to the signed link just
 * read for it, or 404 when there is none or it is not on a media host.
 */
export function freshMediaRedirect(url: string | undefined): Response {
  if (!url || !isTrustedMediaSource(url)) {
    return new Response('Media not found\n', {
      headers: {
        'Cache-Control': 'public, max-age=60',
        'Content-Type': 'text/plain; charset=utf-8',
      },
      status: 404,
    });
  }

  return new Response(null, {
    headers: { 'Cache-Control': REDIRECT_CACHE_CONTROL, Location: url },
    status: 302,
  });
}
