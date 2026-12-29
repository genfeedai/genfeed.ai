import {
  getInstagramErrorCode,
  getInstagramRetryAfterMs,
  isInstagramAuthorizationError,
  isInstagramMediaMissingError,
  isInstagramProfessionalAccountError,
  isInstagramRateLimitError,
  isInstagramScopeError,
  isUserRecoverableInstagramFailure,
} from '@api/services/integrations/instagram/utils/instagram-error.util';

function graphError(
  code: number,
  message = 'error',
  status = 400,
  retryAfter?: string,
) {
  return {
    response: {
      data: { error: { code, message } },
      headers: retryAfter === undefined ? {} : { 'retry-after': retryAfter },
      status,
    },
  };
}

describe('Instagram error utilities', () => {
  describe('isInstagramMediaMissingError', () => {
    const answer = (error: Record<string, unknown>, status = 400) => ({
      response: { data: { error }, status },
    });

    it('recognizes the answer for media that does not exist', () => {
      expect(
        isInstagramMediaMissingError(
          answer({
            code: 100,
            error_subcode: 33,
            message:
              "Unsupported get request. Object with ID '1' does not exist, cannot be loaded due to missing permissions, or does not support this operation.",
            type: 'GraphMethodException',
          }),
        ),
      ).toBe(true);
    });

    it.each([
      [
        'an unknown field',
        answer({
          code: 100,
          message: '(#100) Tried accessing nonexisting field (comments_count)',
          type: 'OAuthException',
        }),
      ],
      ['an expired login', answer({ code: 190, type: 'OAuthException' })],
      ['a missing permission', answer({ code: 10, type: 'OAuthException' })],
      ['a rate limit', answer({ code: 4, type: 'OAuthException' }, 429)],
      ['an outage', { response: { data: 'Bad gateway', status: 502 } }],
      ['a network failure', new Error('socket hang up')],
    ])('does not take %s for missing media', (_name, error) => {
      expect(isInstagramMediaMissingError(error)).toBe(false);
    });
  });

  it.each([undefined, null])(
    'treats an absent provider error (%s) as unclassified',
    (error) => {
      expect(getInstagramErrorCode(error)).toBeUndefined();
      expect(isInstagramAuthorizationError(error)).toBe(false);
      expect(isInstagramScopeError(error)).toBe(false);
      expect(isInstagramRateLimitError(error)).toBe(false);
      expect(isInstagramProfessionalAccountError(error)).toBe(false);
      expect(getInstagramRetryAfterMs(error, 1_000, 5_000)).toBe(1_000);
    },
  );

  it('classifies revoked tokens separately from missing permissions', () => {
    expect(isInstagramAuthorizationError(graphError(190))).toBe(true);
    expect(isInstagramAuthorizationError(graphError(102))).toBe(true);
    expect(isInstagramScopeError(graphError(190))).toBe(false);
    expect(isInstagramScopeError(graphError(10, 'Permission denied'))).toBe(
      true,
    );
    expect(isInstagramAuthorizationError(graphError(10))).toBe(false);
  });

  it('classifies professional-account limitations as a dedicated state', () => {
    const error = graphError(
      10,
      'The Instagram account must be a professional account',
    );

    expect(isInstagramProfessionalAccountError(error)).toBe(true);
    expect(isInstagramScopeError(error)).toBe(false);
    expect(isInstagramAuthorizationError(error)).toBe(false);
  });

  it('classifies rate limits and bounds provider retry instructions', () => {
    const error = graphError(17, 'User request limit reached', 429, '30');

    expect(isInstagramRateLimitError(error)).toBe(true);
    expect(getInstagramRetryAfterMs(error, 1_000, 5_000)).toBe(5_000);
  });

  it.each([
    ['a rejected grant', { category: 'authorization' as const }, false],
    ['a redirect mismatch', { category: 'redirect_mismatch' as const }, false],
    [
      'a 400 refusal',
      { category: 'http_exception' as const, httpStatus: 400 },
      true,
    ],
    [
      'a 503 refusal',
      { category: 'http_exception' as const, httpStatus: 503 },
      false,
    ],
    [
      'a refusal without a status',
      { category: 'http_exception' as const },
      false,
    ],
    ['a provider failure', { category: 'provider_failure' as const }, false],
    ['a configuration error', { category: 'configuration' as const }, false],
    ['an unknown error', { category: 'unknown' as const }, false],
  ])('reports %s as user recoverable: %s', (_name, log, expected) => {
    expect(isUserRecoverableInstagramFailure(log)).toBe(expected);
  });
});
