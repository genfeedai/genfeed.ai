import { Platform } from '@genfeedai/contracts';
import type { OutlierLibraryPlatform } from '@genfeedai/contracts/interfaces';

/**
 * Creators read per platform per week (#11642), kept here next to the other
 * plan numbers so a change is a reviewed commit and no environment variable.
 * When a cap is reached the oldest reads wait for the next week.
 *
 * - TikTok costs about $0.06 a creator (20 posts at $0.003). The Apify plan
 *   is $19 a month for everything, so the read gets 30 creators a week, about
 *   $8 a month, and leaves the rest for trends and the app's own lookups. It
 *   was 100 (about $26 a month) until 7 Dec 2026, when four mornings of it took
 *   the account to 90% of the limit. Raising this is a reviewed commit, and
 *   only together with a higher Apify limit.
 * - Instagram reads through Business Discovery on a Genfeed-owned professional
 *   account and costs nothing.
 * - X costs about $0.11 a creator: 20 posts at $0.005 and one user lookup at
 *   $0.01. 20 creators a week is about $2.20 a week, and the daily share of 4
 *   is at most $0.44 a day.
 * - YouTube is 0 until the Analytics & Reporting amendment (#11639) closes: a
 *   YouTube multiple is derived from API data and may not be stored before it.
 */
export const OUTLIER_WEEKLY_READ_CAPS: Readonly<
  Record<OutlierLibraryPlatform, number>
> = {
  [Platform.INSTAGRAM]: 200,
  [Platform.TIKTOK]: 30,
  [Platform.TWITTER]: 20,
  [Platform.YOUTUBE]: 0,
};

/** The most posts one read asks for; also what the baseline looks back over. */
export const OUTLIER_READ_POST_LIMIT = 20;

/**
 * A claimed creator that is not completed within this long becomes claimable
 * again, so a worker that dies never loses a creator.
 */
export const OUTLIER_READ_CLAIM_LEASE_MS = 20 * 60 * 1000;

/**
 * The daily run reads at most a fifth of a platform's cap, so a week of runs
 * spreads the spend and a day that fails is made up on a later one.
 */
export const OUTLIER_DAILY_READ_SHARE = 5;

/** Name every scraper run of the weekly read carries in the run history. */
export const OUTLIER_WEEKLY_READ_APIFY_CALLER = 'outlier-library.weekly-read';

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
/** 1970-01-05 was a Monday 00:00 UTC; weeks count from it. */
const FIRST_MONDAY_MS = Date.UTC(1970, 0, 5);

/** Monday 00:00 UTC of the week `now` falls in. */
export function startOfReadWeek(now: Date): Date {
  const weeks = Math.floor((now.getTime() - FIRST_MONDAY_MS) / WEEK_MS);
  return new Date(FIRST_MONDAY_MS + weeks * WEEK_MS);
}

/**
 * Creators a small model may be asked about per day (#12356). It is asked once
 * for a creator with no niche yet and the answer is kept, so the spend ends
 * once the tracked creators are covered. A failed call counts too.
 * Raising this is a reviewed commit, never an environment variable.
 */
export const OUTLIER_NICHE_MODEL_DAILY_CAP = 20;

/**
 * Video analysis (#12311), approved by the owner on 2026-12-28: 35 videos or
 * $0.25 a week for the whole platform, whichever comes first. Raising either is
 * a reviewed commit, never an environment variable.
 */
export const OUTLIER_ANALYSIS_WEEKLY_CAP = 35;
export const OUTLIER_ANALYSIS_WEEKLY_COST_USD = 0.25;
/** The daily run takes at most a fifth of the week, like the creator reads. */
export const OUTLIER_ANALYSIS_DAILY_CAP =
  OUTLIER_ANALYSIS_WEEKLY_CAP / OUTLIER_DAILY_READ_SHARE;
/** Videos one run may open, so a day of unusable files ends. */
export const OUTLIER_ANALYSIS_DAILY_FILE_CAP = 3 * OUTLIER_ANALYSIS_DAILY_CAP;
export const OUTLIER_ANALYSIS_MAX_SECONDS = 90;
export const OUTLIER_ANALYSIS_MAX_OUTPUT_TOKENS = 2_000;
/**
 * The highest price per million tokens a supplier may charge for the call. It
 * travels with the request, and OpenRouter refuses the call when no supplier is
 * at or under it. That shuts out the priority tier ($0.45 and $2.70).
 */
export const OUTLIER_ANALYSIS_MAX_PRICE = { completion: 1.65, prompt: 0.275 };
/** Instructions, answer schema and prompt, counted as one token per byte. */
export const OUTLIER_ANALYSIS_MAX_TEXT_TOKENS = 4_000;
/** Google samples one frame a second: about 300 tokens at high resolution. */
const VIDEO_TOKENS_PER_SECOND = 300;
const AUDIO_TOKENS_PER_SECOND = 32;
/** The request cannot cap the audio price, so this is the priority tier's. */
const AUDIO_MAX_PRICE = 0.9;
const BILLED_SECONDS = OUTLIER_ANALYSIS_MAX_SECONDS + 1;
/**
 * The most one call can cost, about $0.0145, taken from the week before the
 * call and settled to the real cost after it. Every part is a limit of the
 * request: length, text, answer (thinking included) and price. The usual
 * 30-second video is about $0.0035. A call that still costs more stops every
 * later call until the analyzer version changes.
 */
export const OUTLIER_ANALYSIS_MAX_CALL_USD =
  Math.ceil(
    (BILLED_SECONDS * VIDEO_TOKENS_PER_SECOND +
      OUTLIER_ANALYSIS_MAX_TEXT_TOKENS) *
      OUTLIER_ANALYSIS_MAX_PRICE.prompt +
      BILLED_SECONDS * AUDIO_TOKENS_PER_SECOND * AUDIO_MAX_PRICE +
      OUTLIER_ANALYSIS_MAX_OUTPUT_TOKENS *
        OUTLIER_ANALYSIS_MAX_PRICE.completion,
  ) / 1_000_000;
/** Changes with the prompt, the model or the limits above. */
export const OUTLIER_ANALYZER_VERSION = 'v1';
/** A claim older than this belongs to a run that died. */
export const OUTLIER_ANALYSIS_CLAIM_MS = 60 * 60 * 1000;
/** Only platforms whose official read returns the video's file. */
export const OUTLIER_ANALYSIS_PLATFORMS: readonly OutlierLibraryPlatform[] = [
  Platform.INSTAGRAM,
  Platform.TWITTER,
];
