import { EVENT_SLUGS } from '@genfeedai/contracts/constants';
import { publicPathname } from './locale-pages';

// An optional two-letter language, then the event's own path.
const EVENT_ROUTE = new RegExp(
  `^((?:/[a-z]{2})?/(?:${EVENT_SLUGS.join('|')}))(?:/|$)`,
);

/**
 * The event landing page a route belongs to, in its own language, or null off
 * the event pages. A logo on any page of an event flow leads there, never to
 * the homepage: an ad visitor who leaves it has left the offer.
 */
export function eventHomeHref(pathname: string | null): string | null {
  return publicPathname(pathname).match(EVENT_ROUTE)?.[1] ?? null;
}
