import type { OutputCheckMode } from '@genfeedai/contracts/interfaces';

const MICROS_PER_USD = 1_000_000;

/**
 * Scripts are only observed: the check records what it would have done and the
 * customer gets the script as written. `repair` turns on the one rewrite and
 * the stop before media; the recorded results decide when.
 */
export const SCRIPT_CHECK_MODE: OutputCheckMode = 'observe';

/** The most Genfeed pays per UTC day for output checks and repairs together. */
export const OUTPUT_CHECK_DAILY_CAP_MICROS = 25 * MICROS_PER_USD;

/** The most of that one organization can use, so none can use it up for the rest. */
export const OUTPUT_CHECK_ORGANIZATION_DAILY_CAP_MICROS = 2 * MICROS_PER_USD;
