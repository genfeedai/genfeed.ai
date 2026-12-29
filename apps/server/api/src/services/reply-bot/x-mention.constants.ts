/** X Activity API event for a post that mentions the subscribed account. */
export const X_MENTION_EVENT_TYPE = 'post.mention.create';

/** Marks the subscriptions Genfeed created, so it never touches another one. */
export const X_MENTION_SUBSCRIPTION_TAG = 'genfeed-agent-mentions';

/** What X bills per delivered mention (docs.x.com pricing, December 2026). */
export const X_MENTION_PRICE_USD = 0.005;

/** Delivered mentions per calendar month before Genfeed unsubscribes: $50. */
export const X_MENTION_MONTHLY_LIMIT = 10_000;

/** How often a delivery past the limit tries to unsubscribe again. */
export const X_MENTION_LIMIT_RETRY_EVERY = 100;

/**
 * Per-call timeout while X waits for the delivery's answer. Unsubscribing
 * takes three calls and X gives up on a webhook after 10 seconds.
 */
export const X_MENTION_DELIVERY_TIMEOUT_MS = 2_500;

/** How long reading one post may take while X waits for the answer. */
export const X_MENTION_POST_READ_TIMEOUT_MS = 2_500;

/** Agent threads one linked account can start from X in 24 hours. */
export const X_MENTION_DAILY_ACCOUNT_LIMIT = 20;
