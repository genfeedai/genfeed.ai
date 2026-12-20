import { ApiKeyScope } from '@genfeedai/contracts';
import { API_KEY_SCOPE_PRESETS } from '@genfeedai/contracts/constants';

export const MINUTE_MS = 60 * 1000;
export const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

/** An unpaid workspace, its key and its claim token. */
export const AGENT_SIGNUP_TTL_MS = 72 * HOUR_MS;
/** How many unpaid workspaces may exist at once, on the whole platform. */
export const MAX_OPEN_AGENT_SIGNUPS = 100;
/** How long a paid workspace waits for its person to claim it. */
export const PAID_AGENT_SIGNUP_TTL_MS = 365 * DAY_MS;
/** How long the agent's key works after the payment. */
export const PAID_AGENT_SIGNUP_KEY_TTL_MS = 30 * DAY_MS;

/** A claimed signup's agent has this long to collect its new key. */
export const CLAIMED_AGENT_SIGNUP_EXCHANGE_TTL_MS = 30 * DAY_MS;

/** What the agent's key may do before the payment: read the brand, write drafts. */
export const AGENT_SIGNUP_SCOPES: readonly ApiKeyScope[] = [
  ApiKeyScope.BRANDS_READ,
  ApiKeyScope.POSTS_READ,
  ApiKeyScope.POSTS_DRAFT,
  ApiKeyScope.CREDITS_READ,
];
/** The payment adds images and videos, never channels or publishing. */
export const PAID_AGENT_SIGNUP_SCOPES: readonly ApiKeyScope[] = [
  ...AGENT_SIGNUP_SCOPES,
  ApiKeyScope.IMAGES_READ,
  ApiKeyScope.IMAGES_CREATE,
  ApiKeyScope.VIDEOS_READ,
  ApiKeyScope.VIDEOS_CREATE,
];
/** A claimed workspace's agent works like any agent its person connects. */
export const CLAIMED_AGENT_SIGNUP_SCOPES: readonly string[] =
  API_KEY_SCOPE_PRESETS.mcp;
