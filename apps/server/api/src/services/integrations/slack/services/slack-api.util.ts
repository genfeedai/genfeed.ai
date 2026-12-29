import type {
  SlackApiFailureKind,
  SlackResponse,
} from '@api/services/integrations/slack/services/slack-api.types';
import { isRecord } from '@genfeedai/utils/data/extract.util';
import { traced } from '@libs/tracing/traced';
import type { AxiosResponse } from 'axios';
import { firstValueFrom, type Observable } from 'rxjs';

export const SLACK_API_URL = 'https://slack.com/api';

const FAILURE_CODES: Record<SlackApiFailureKind, string> = {
  channel_unavailable: 'channel_disconnected',
  rate_limited: 'rate_limited',
  rejected: 'content_rejected',
  token_revoked: 'channel_disconnected',
  unavailable: 'provider_unavailable',
};

const TOKEN_ERRORS = new Set([
  'token_revoked',
  'account_inactive',
  'invalid_auth',
]);
const CHANNEL_ERRORS = new Set([
  'not_in_channel',
  'channel_not_found',
  'is_archived',
]);

export class SlackApiError extends Error {
  readonly code: string;
  readonly isRetryable: boolean;

  constructor(
    message: string,
    readonly kind: SlackApiFailureKind,
    readonly statusCode: number | undefined,
    readonly retryAfterMs?: number,
    /** Slack's own `error` code, when it gave one. */
    readonly slackError?: string,
  ) {
    super(message);
    this.name = 'SlackApiError';
    this.code = FAILURE_CODES[kind];
    this.isRetryable = kind === 'rate_limited' || kind === 'unavailable';
  }
}

function classifyError(error: string | undefined): SlackApiFailureKind {
  if (error === 'ratelimited' || error === 'rate_limited')
    return 'rate_limited';
  if (error && TOKEN_ERRORS.has(error)) return 'token_revoked';
  if (error && CHANNEL_ERRORS.has(error)) return 'channel_unavailable';
  return 'rejected';
}

function readRetryAfterMs(headers: unknown): number | undefined {
  if (!isRecord(headers)) return undefined;
  const seconds = Number(headers['retry-after']);
  return Number.isFinite(seconds) && seconds >= 0 ? seconds * 1000 : undefined;
}

/**
 * Sends one Web API call and turns every way it can fail into a
 * `SlackApiError`. The request must accept every HTTP status
 * (`validateStatus: () => true`), so the answer is read here.
 */
export const sendSlackRequest = traced(
  'sendSlackRequest',
  async <T extends SlackResponse>(
    method: string,
    request: () => Observable<AxiosResponse<T>>,
  ): Promise<T> => {
    let statusCode: number | undefined;
    let data: T | undefined;
    let retryAfterMs: number | undefined;
    try {
      const response = await firstValueFrom(request());
      statusCode = response.status;
      data = response.data;
      retryAfterMs = readRetryAfterMs(response.headers);
    } catch (error: unknown) {
      throw new SlackApiError(
        `Slack ${method} did not answer: ${error instanceof Error ? error.name : 'request failed'}`,
        'unavailable',
        undefined,
      );
    }

    if (statusCode === 429) {
      throw new SlackApiError(
        `Slack rate limit on ${method}`,
        'rate_limited',
        429,
        retryAfterMs,
      );
    }
    if (statusCode !== undefined && statusCode >= 500) {
      throw new SlackApiError(
        `Slack ${method} is unavailable`,
        'unavailable',
        statusCode,
      );
    }
    if (data?.ok) {
      return data;
    }

    const kind = classifyError(data?.error);
    throw new SlackApiError(
      kind === 'rate_limited'
        ? `Slack rate limit on ${method}`
        : `Slack ${method} failed: ${data?.error ?? `HTTP ${statusCode ?? 'unknown'}`}`,
      kind,
      statusCode,
      kind === 'rate_limited' ? retryAfterMs : undefined,
      data?.error,
    );
  },
);
