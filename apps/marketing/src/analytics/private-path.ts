import { GIFT_ROUTES } from '@data/gift-paths';

// The directory and the internal route the gift pages rewrite to.
const GIFT_PATH = /(?:\/|%2f)(?:gift-pages|gifts)(?:[/?#]|%2f|%3f|%23|$)/i;
/**
 * A lead invite link, `/@<handle>/invite/<key>`, plain or URL-encoded, or the
 * internal route it rewrites to. The key in it is the lead's only credential,
 * so no page view, URL property or error report may carry it off the page.
 * Links sent before the move to `/@` read `/u/<handle>/invite/<key>`; they now
 * land on the 404 page with a key that may still be live, so they match too.
 */
const INVITE_PATH_PATTERN =
  /(?:\/|%2f)(?:@|%40|(?:creator-profile|u)(?:\/|%2f))[^/?#]+?(?:\/|%2f)invite(?:\/|%2f|$)/i;

// A buyer's order token or checkout session grants access without a login.
// Match localized paths and URLs embedded in an encoded referrer too.
const ORDER_PATH = new RegExp(
  `(?:/|%2f)(?:christmas|${GIFT_ROUTES.join('|')})(?:/|%2f)(?:film|photos|thanks)(?:[/?#]|%2f|%3f|%23|$)`,
  'i',
);

export function hasPrivatePath(value: string): boolean {
  return (
    GIFT_PATH.test(value) ||
    INVITE_PATH_PATTERN.test(value) ||
    ORDER_PATH.test(value)
  );
}
