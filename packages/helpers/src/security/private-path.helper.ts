import { EVENT_SLUGS } from '@genfeedai/contracts/constants';

// Website paths that carry a credential or a private page. Every pattern also
// matches a localized path and a path inside a URL-encoded URL.

// The directory and the internal route the gift pages rewrite to.
const GIFT_PATH = /(?:\/|%2f)(?:gift-pages|gifts)(?:[/?#]|%2f|%3f|%23|$)/i;

/**
 * A lead invite page, its older address and the internal route it rewrites to.
 * The key in it is the lead's only credential, so no page view, URL property,
 * error report or signup record may carry it off the page.
 */
const INVITE_PATH =
  /(?:\/|%2f)(?:@|%40|(?:creator-profile|u)(?:\/|%2f))[^/?#]+?(?:\/|%2f)invite(?:\/|%2f|$)/i;

// The API the invite page reads and posts to carries the same key.
const INVITE_API_PATH = /(?:\/|%2f)public(?:\/|%2f)previews(?:\/|%2f)/i;

// An article draft opens with the signed token in its own address.
const DRAFT_PATH =
  /(?:\/|%2f)articles(?:\/|%2f)[^/?#]+?(?:\/|%2f)preview(?:[/?#]|%2f|%3f|%23|$)/i;

// A buyer's order token or checkout session grants access without a login.
const ORDER_PATH = new RegExp(
  `(?:/|%2f)(?:${EVENT_SLUGS.join('|')})(?:/|%2f)(?:film|photos|thanks)(?:[/?#]|%2f|%3f|%23|$)`,
  'i',
);

const PRIVATE_PATHS = [
  GIFT_PATH,
  INVITE_PATH,
  INVITE_API_PATH,
  DRAFT_PATH,
  ORDER_PATH,
];

/** Whether a path or URL names a private page. Refuse it whole, never shorten it. */
export function hasPrivatePath(value: string): boolean {
  return PRIVATE_PATHS.some((pattern) => pattern.test(value));
}
