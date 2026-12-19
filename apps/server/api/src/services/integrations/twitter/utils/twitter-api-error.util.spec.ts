import { describe, expect, it } from 'vitest';
import {
  describeTwitterPublishError,
  getTwitterRetryAfterMs,
  isTwitterAuthorizationError,
  isTwitterClientAuthError,
  isTwitterCreditsDepletedError,
  isTwitterOAuthCodeError,
  isTwitterPostNotFound,
  isTwitterRateLimitError,
  isTwitterReplyRestrictionError,
  isTwitterScopeOrTierError,
  mapTwitterApiError,
  TwitterProviderError,
  toTwitterProviderError,
  X_CREDENTIAL_ERROR,
  X_CREDITS_DEPLETED_ERROR,
  X_RATE_LIMIT_ERROR,
  X_TIER_LIMITATION_ERROR,
} from './twitter-api-error.util';

describe('mapTwitterApiError', () => {
  it('maps access-level and 403 failures to a tier-limitation class', () => {
    expect(
      mapTwitterApiError(new Error('403 Client Forbidden — access level')),
    ).toBe(X_TIER_LIMITATION_ERROR);
    expect(
      mapTwitterApiError({
        code: 453,
        message: 'You currently have access to a subset of X API V2 endpoints',
      }),
    ).toBe(X_TIER_LIMITATION_ERROR);
    expect(
      mapTwitterApiError({
        data: { status: 403, title: 'client-not-enrolled' },
        status: 403,
      }),
    ).toBe(X_TIER_LIMITATION_ERROR);
  });

  it('maps rate limits to a distinct class and surfaces reset timing', () => {
    expect(mapTwitterApiError(new Error('429 Too Many Requests'))).toBe(
      X_RATE_LIMIT_ERROR,
    );
    expect(
      mapTwitterApiError({
        code: 429,
        message: 'Rate limit exceeded',
        rateLimit: { reset: Date.parse('2026-08-18T00:53:20.000Z') / 1000 },
      }),
    ).toBe('X is busy. Try again after 2026-08-18T00:53:20.000Z.');
  });

  it.each([
    [402, 'https://api.x.com/2/problems/credits-depleted', 'credits depleted'],
    [
      403,
      'https://api.x.com/2/problems/spend-cap-reached',
      'Monthly spend cap reached',
    ],
  ])(
    'names depleted credits on a %s that carries quota headers',
    (code, type, detail) => {
      const error = Object.assign(
        new Error(`Request failed with code ${code} - ${detail}`),
        {
          code,
          data: { detail, status: code, type },
          rateLimit: { limit: 300, remaining: 299, reset: 1_797_634_919 },
        },
      );

      expect(isTwitterRateLimitError(error)).toBe(false);
      expect(mapTwitterApiError(error)).toBe(X_CREDITS_DEPLETED_ERROR);
    },
  );

  it('maps missing-credential failures separately from tier limits', () => {
    expect(
      mapTwitterApiError(new Error('401 Unauthorized — token expired')),
    ).toBe(X_CREDENTIAL_ERROR);
    expect(
      mapTwitterApiError({
        message: 'Twitter credential not found',
        status: 401,
      }),
    ).toBe(X_CREDENTIAL_ERROR);
  });

  it('keeps unknown failures readable instead of inventing a class', () => {
    expect(
      mapTwitterApiError(new Error('Tweet not found or incomplete response')),
    ).toBe('Tweet not found or incomplete response');
  });

  it('classifies 401 as authorization, 403/453 as tier, and 429 as rate-limit', () => {
    expect(isTwitterAuthorizationError({ response: { status: 401 } })).toBe(
      true,
    );
    expect(
      isTwitterAuthorizationError({
        response: { data: { title: 'client-not-enrolled' }, status: 403 },
      }),
    ).toBe(false);
    expect(
      isTwitterScopeOrTierError({
        response: { data: { title: 'client-not-enrolled' }, status: 403 },
      }),
    ).toBe(true);
    expect(isTwitterRateLimitError({ response: { status: 429 } })).toBe(true);
    expect(
      getTwitterRetryAfterMs(
        { response: { headers: { 'retry-after': '2' }, status: 429 } },
        1_000,
        5_000,
      ),
    ).toBe(2_000);
  });

  it('distinguishes callback-code failures from client configuration failures', () => {
    expect(
      isTwitterOAuthCodeError({
        data: {
          error: 'invalid_grant',
          error_description: 'The authorization code has expired',
        },
      }),
    ).toBe(true);
    expect(
      isTwitterOAuthCodeError({
        response: {
          data: {
            error: 'invalid_client',
            error_description: 'Client authentication failed',
          },
          status: 401,
        },
      }),
    ).toBe(false);
  });

  it('classifies a 401 ApiResponseError-shaped invalid_client/unauthorized_client body as a deployment credential error', () => {
    expect(
      isTwitterClientAuthError({
        data: {
          error: 'unauthorized_client',
          error_description: 'Client authentication failed',
        },
        response: {
          data: {
            error: 'unauthorized_client',
            error_description: 'Client authentication failed',
          },
          status: 401,
        },
        status: 401,
      }),
    ).toBe(true);

    expect(
      isTwitterClientAuthError({
        error: 'invalid_client',
        response: { status: 401 },
      }),
    ).toBe(true);
  });

  it('does not classify an expired authorization code as a client credential error', () => {
    expect(
      isTwitterClientAuthError({
        data: {
          error: 'invalid_grant',
          error_description: 'The authorization code has expired',
        },
      }),
    ).toBe(false);
  });
});

describe('describeTwitterPublishError', () => {
  it('appends the detail X sent when the SDK message omits it', () => {
    const error = Object.assign(new Error('Request failed with code 403'), {
      data: { detail: 'Duplicate content.', title: 'Forbidden' },
    });

    expect(describeTwitterPublishError(error)).toBe(
      'Request failed with code 403 - Duplicate content.',
    );
  });

  it('names an out-of-credits X account', () => {
    const error = Object.assign(new Error('Request failed with code 402'), {
      code: 402,
      data: {
        detail: 'Your account does not have any credits.',
        title: 'CreditsDepleted',
        type: 'https://api.x.com/2/problems/credits-depleted',
      },
    });

    expect(isTwitterCreditsDepletedError(error)).toBe(true);
    expect(describeTwitterPublishError(error)).toBe(
      `${X_CREDITS_DEPLETED_ERROR} (Request failed with code 402 - Your account does not have any credits.)`,
    );
  });

  it('falls back to the title when X sent no detail', () => {
    const error = Object.assign(new Error('Request failed with code 403'), {
      data: { title: 'Forbidden' },
    });

    expect(describeTwitterPublishError(error)).toBe(
      'Request failed with code 403 - Forbidden',
    );
  });

  it('leaves a message that already carries the reason untouched', () => {
    const error = Object.assign(
      new Error('Request failed with code 403 - Duplicate content'),
      { data: { detail: 'Duplicate content' } },
    );

    expect(describeTwitterPublishError(error)).toBe(
      'Request failed with code 403 - Duplicate content',
    );
  });

  it('returns the plain message when there is no response body', () => {
    expect(describeTwitterPublishError(new Error('socket hang up'))).toBe(
      'socket hang up',
    );
  });
});

describe('isTwitterPostNotFound', () => {
  const notFound = {
    title: 'Not Found Error',
    type: 'https://api.twitter.com/2/problems/resource-not-found',
  };

  it.each([
    [
      'a partial response with only a not-found problem',
      { errors: [notFound] },
    ],
    [
      'a thrown error whose body carries the problem type itself',
      Object.assign(new Error('Request failed with code 404'), {
        data: {
          title: 'Not Found Error',
          type: 'https://api.x.com/2/problems/resource-not-found',
        },
      }),
    ],
    [
      'a thrown error carrying the problem',
      Object.assign(new Error('Request failed with code 404'), {
        errors: [notFound],
      }),
    ],
  ])('is true for %s', (_label, lookup) => {
    expect(isTwitterPostNotFound(lookup)).toBe(true);
  });

  it.each([
    ['a found post', { data: { id: '1' } }],
    [
      'a post found next to a problem',
      { data: { id: '1' }, errors: [notFound] },
    ],
    [
      'a post X will not show',
      {
        errors: [
          {
            type: 'https://api.twitter.com/2/problems/not-authorized-for-resource',
          },
        ],
      },
    ],
    ['a bare error', new Error('boom')],
    ['nothing', undefined],
  ])('is false for %s', (_label, lookup) => {
    expect(isTwitterPostNotFound(lookup)).toBe(false);
  });
});

describe('toTwitterProviderError', () => {
  it('classifies X 403 monthly spend cap as non-retryable with providerBalance', () => {
    const raw = Object.assign(
      new Error(
        'Request failed with code 403 - Forbidden: Your monthly spend cap has been reached. (see https://api.x.com/2/problems/spend-cap-reached)',
      ),
      {
        code: 403,
        data: {
          detail: 'Your monthly spend cap has been reached.',
          status: 403,
          title: 'Forbidden',
          type: 'https://api.x.com/2/problems/spend-cap-reached',
        },
      },
    );

    const typed = toTwitterProviderError(raw);
    expect(typed).toBeInstanceOf(TwitterProviderError);
    expect(typed).toMatchObject({
      code: 403,
      isRetryable: false,
      providerBalance: {
        failure: 'insufficient-credit',
        provider: 'twitter',
      },
      reason: 'spend_cap_reached',
      statusCode: 403,
    });
  });

  it('classifies X 403 reply/quote restriction as non-retryable without providerBalance', () => {
    const raw = Object.assign(
      new Error(
        'Request failed with code 403 - Authorization Error: You can only reply to or quote posts where you are mentioned or are the author. (see https://api.x.com/2/problems/not-authorized-for-resource)',
      ),
      {
        code: 403,
        data: {
          detail:
            'You can only reply to or quote posts where you are mentioned or are the author.',
          status: 403,
          title: 'Authorization Error',
          type: 'https://api.x.com/2/problems/not-authorized-for-resource',
        },
      },
    );

    expect(isTwitterReplyRestrictionError(raw)).toBe(true);
    const typed = toTwitterProviderError(raw);
    expect(typed).toBeInstanceOf(TwitterProviderError);
    expect(typed).toMatchObject({
      code: 403,
      isRetryable: false,
      providerBalance: undefined,
      reason: 'reply_restricted',
      statusCode: 403,
    });
  });

  it('leaves unrelated errors unchanged', () => {
    const raw = new Error('socket hang up');
    expect(toTwitterProviderError(raw)).toBe(raw);
  });
});
