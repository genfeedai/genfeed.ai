import {
  classifyAnalyticsCollectionError,
  delayedAnalyticsCollectionFailure,
} from './analytics-collection-state';

describe('analytics collection failure classification', () => {
  it.each([
    [{ response: { status: 401 } }, 'analytics.authentication_failed', false],
    [{ status: 404 }, 'analytics.metrics_delayed', true],
    [{ statusCode: 429 }, 'analytics.rate_limited', true],
    [{ status: 422 }, 'analytics.collection_failed', true],
    [{ status: 503 }, 'analytics.provider_unavailable', true],
    [
      {
        response: { data: { error: 'invalid_grant' }, status: 400 },
      },
      'analytics.authentication_failed',
      false,
    ],
    [
      {
        response: {
          data: { error: { errors: [{ reason: 'authError' }] } },
          status: 400,
        },
      },
      'analytics.authentication_failed',
      false,
    ],
    [
      {
        response: {
          data: { error: { errors: [{ reason: 'invalidParameter' }] } },
          status: 400,
        },
      },
      'analytics.collection_failed',
      true,
    ],
  ])('classifies sanitized provider failures', (error, code, isRetryable) => {
    expect(classifyAnalyticsCollectionError(error, 'Twitter')).toEqual(
      expect.objectContaining({ code, isRetryable }),
    );
  });

  // Meta reports a login, permission or rate limit problem as HTTP 400.
  it.each([
    [190, 'analytics.authentication_failed', false],
    [10, 'analytics.authentication_failed', false],
    [200, 'analytics.authentication_failed', false],
    [4, 'analytics.rate_limited', true],
    [80002, 'analytics.rate_limited', true],
    [100, 'analytics.collection_failed', true],
  ])('classifies Meta error code %i as %s', (metaCode, code, isRetryable) => {
    const error = {
      response: {
        data: { error: { code: metaCode, type: 'OAuthException' } },
        status: 400,
      },
    };
    expect(classifyAnalyticsCollectionError(error, 'Instagram')).toEqual(
      expect.objectContaining({ code, isRetryable }),
    );
  });

  it('preserves exact-account attribution failures', () => {
    expect(
      classifyAnalyticsCollectionError(
        {
          analyticsFailure: {
            code: 'analytics.account_ambiguous',
            isRetryable: false,
            message: 'too many accounts',
          },
        },
        'Instagram',
      ),
    ).toEqual({
      code: 'analytics.account_ambiguous',
      isRetryable: false,
      message: 'too many accounts',
    });
  });

  it('represents delayed metrics as a retryable collection failure', () => {
    expect(delayedAnalyticsCollectionFailure('Twitter')).toEqual({
      code: 'analytics.metrics_delayed',
      isRetryable: true,
      message: 'Twitter has not made analytics available yet.',
    });
  });
});
