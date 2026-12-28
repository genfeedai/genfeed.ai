/**
 * Persisted on `Ingredient.generationError` when the stuck-ingredient cron gave
 * up waiting. It is a guess, not a provider verdict, so a late successful
 * callback may still finalize the asset.
 */
export const INGREDIENT_PROCESSING_TIMEOUT_ERROR = 'Processing timed out';

/**
 * How long a video placeholder may stay PROCESSING before the stuck-ingredient
 * cron fails it. The dispatch claim reads the same value to decide when an
 * unsubmitted claim can be released.
 */
export const INGREDIENT_PROCESSING_TIMEOUT_MS = 30 * 60 * 1000;

/**
 * How long the recovery sweep keeps asking a provider about an accepted video.
 * Past it nobody reads the job again, so its output will never arrive.
 */
export const INGREDIENT_TIMEOUT_RECOVERY_WINDOW_MS = 14 * 24 * 60 * 60 * 1000;

/** An image comes back in seconds to a couple of minutes, so the cron fails one sooner. */
export const INGREDIENT_IMAGE_PROCESSING_TIMEOUT_MS = 10 * 60 * 1000;

/**
 * How long a direct upload may still be sent and confirmed. The presigned grant
 * promises the caller this much, so the cron must not fail its row sooner.
 */
export const DIRECT_UPLOAD_WINDOW_SECONDS = 60 * 60;
