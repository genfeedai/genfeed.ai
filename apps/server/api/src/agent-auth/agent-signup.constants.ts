export const MINUTE_MS = 60 * 1000;
export const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

/** An unpaid workspace, its key and its claim token. */
export const AGENT_SIGNUP_TTL_MS = 72 * HOUR_MS;
/** How long a paid workspace waits for its person to claim it. */
export const PAID_AGENT_SIGNUP_TTL_MS = 365 * DAY_MS;
/** How long the agent's key works after the payment. */
export const PAID_AGENT_SIGNUP_KEY_TTL_MS = 30 * DAY_MS;
