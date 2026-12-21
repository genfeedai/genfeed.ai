/**
 * What a failed Slack call means. Slack answers most failures with HTTP 200
 * and a documented `error` code; a rate limit is HTTP 429 with `Retry-After`.
 */
export type SlackApiFailureKind =
  /** `token_revoked`, `account_inactive`, `invalid_auth`. */
  | 'token_revoked'
  /** `not_in_channel`, `channel_not_found`, `is_archived`. */
  | 'channel_unavailable'
  /** HTTP 429 (or `ratelimited`): wait `retryAfterMs`. */
  | 'rate_limited'
  /** Any other documented error: Slack refused this message. */
  | 'rejected'
  /** 5xx or no answer: the message may or may not have been posted. */
  | 'unavailable';

/** The parts of a Web API answer Genfeed reads. */
export interface SlackResponse {
  channel?: unknown;
  channels?: unknown;
  error?: string;
  messages?: unknown;
  ok?: boolean;
  permalink?: string;
  response_metadata?: { next_cursor?: string };
  ts?: string;
}
