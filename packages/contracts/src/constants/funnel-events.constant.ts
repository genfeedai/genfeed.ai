/**
 * Server-side capture names for the two "dark funnel" PostHog events
 * (genfeedai/genfeed.ai#4969). These strings are mirrored 1:1 with the
 * client-side keys in `apps/web/src/lib/analytics/analytics-events.ts`
 * (`ANALYTICS_EVENTS.ONBOARDING_COMPLETED` /
 * `ANALYTICS_EVENTS.FIRST_SUCCESSFUL_PUBLISH`). Kept as plain string
 * constants here rather than shared with the frontend module so the API
 * never imports from `apps/web`.
 */
export const ONBOARDING_COMPLETED_EVENT = 'onboarding_completed';
export const FIRST_SUCCESSFUL_PUBLISH_EVENT = 'first_successful_publish';

/**
 * Server-side: an account was created, whichever page or client it came from.
 * Sent once per account with its workspace. The browser's `signup_completed`
 * covers only members who come through `/onboarding/post-signup`.
 */
export const ACCOUNT_CREATED_EVENT = 'account_created';

/**
 * Server-side activation events (the app only ever emitted generation events
 * from the clipper and `post_published` from the newsletter editor, so
 * "first generation" and "first post" could not be measured). Mirrored 1:1 with
 * `ANALYTICS_EVENTS.GENERATION_COMPLETED` / `ANALYTICS_EVENTS.POST_PUBLISHED`
 * in `apps/web/src/lib/analytics/analytics-events.ts`.
 */
export const GENERATION_COMPLETED_EVENT = 'generation_completed';
export const FIRST_SUCCESSFUL_GENERATION_EVENT = 'first_successful_generation';
export const POST_PUBLISHED_EVENT = 'post_published';

/**
 * Server-side onboarding output events: what the brand scan found and what the
 * first drafts came out as, so a bad run shows up in PostHog instead of in
 * churn. Server-only (no client key); properties carry counts, statuses and
 * platform names, never draft text.
 */
export const ONBOARDING_BRAND_SCANNED_EVENT = 'onboarding_brand_scanned';
export const ONBOARDING_DRAFTS_GENERATED_EVENT = 'onboarding_drafts_generated';

/**
 * A member's thumbs up or down on a generated output, sent server-side when
 * the rating is saved or taken back. Counts and the rating only, never the
 * output text. Onboarding's "I'd post this" and "Not for me" taps arrive here.
 */
export const GENERATION_FEEDBACK_RATED_EVENT = 'generation_feedback_rated';

/**
 * Server-side: an event page buyer paid (genfeed.ai/christmas). Sent once per
 * order, on its first payment. Properties carry the event, the number of looks,
 * the amount and the campaign attribution, never the buyer's email.
 */
export const EVENT_PAID_EVENT = 'event_paid';
