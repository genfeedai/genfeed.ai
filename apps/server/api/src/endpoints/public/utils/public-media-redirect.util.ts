import type { Response } from 'express';

/**
 * Sends a visitor from a public file's permanent address to its signed link.
 *
 * The website embeds this address from another origin, and the API default
 * only allows its own. The link is signed for minutes, so a browser may keep
 * the redirect for one; never a shared cache, which would go on answering
 * after the file stopped being public.
 */
export function redirectToPublicMedia(res: Response, url: string): void {
  res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
  res.setHeader('Cache-Control', 'private, max-age=60');
  res.redirect(302, url);
}
