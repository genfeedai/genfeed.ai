import {
  buildLoggedErrorReport,
  normalizeErrorMessageForFingerprint,
  SENTRY_REPORT_THROTTLE_MS,
  SentryReportThrottle,
} from '@libs/logger/sentry-error-reporter';
import {
  BadRequestException,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';

describe('normalizeErrorMessageForFingerprint', () => {
  it.each([
    ['Failed for brand 12345', 'Failed for brand <n>'],
    ['Lost 0b9c1f3e-2f4d-4c1a-9a0e-5d6f7a8b9c0d scope', 'Lost <id> scope'],
    ['Missing aaaaaaaaaaaaaaaaaaaaaaaa', 'Missing <id>'],
  ])('turns %j into %j', (message, expected) => {
    expect(normalizeErrorMessageForFingerprint(message)).toBe(expected);
  });
});

function upstreamError(status: number): Error {
  return Object.assign(new Error(`Request failed with status code ${status}`), {
    isAxiosError: true,
    response: { status },
  });
}

describe('buildLoggedErrorReport', () => {
  it.each([400, 403, 404, 410, 422, 429])(
    'does not report a provider %i answered to a user call',
    (status) => {
      expect(
        buildLoggedErrorReport({
          message: 'GoogleAdsService listAds failed',
          trace: upstreamError(status),
        }),
      ).toBeNull();
      expect(
        buildLoggedErrorReport({
          message: 'GoogleAdsService listAds failed',
          trace: { error: upstreamError(status) },
        }),
      ).toBeNull();
    },
  );

  describe('malformed provider requests', () => {
    const rejected = (data: unknown, status = 400): Error =>
      Object.assign(new Error(`Request failed with status code ${status}`), {
        config: { url: 'https://graph.facebook.com/v26.0/123?fields=x' },
        isAxiosError: true,
        response: { data, status },
      });
    const missingField = rejected({
      error: {
        code: 100,
        message: '(#100) Tried accessing nonexisting field (comments_count)',
      },
    });

    it('groups one rejected field into one issue, whichever call site logged it', () => {
      const reports = [
        buildLoggedErrorReport({
          message: 'InstagramService getMediaAnalytics failed',
          trace: missingField,
        }),
        buildLoggedErrorReport({
          message: 'Failed to collect Instagram analytics',
          trace: { error: missingField },
        }),
      ];

      for (const report of reports) {
        expect(report?.fingerprint).toEqual([
          'provider-request-malformed',
          'graph.facebook.com',
          '(#<n>) Tried accessing nonexisting field (comments_count)',
        ]);
        expect(report?.tags).toMatchObject({
          providerHost: 'graph.facebook.com',
          providerRequest: 'malformed',
        });
      }
    });

    it.each([
      [
        'an unknown body field',
        {
          error: { message: 'Invalid JSON payload received. Unknown name "x"' },
        },
        400,
      ],
      [
        'an unknown parameter',
        { error: { message: "Unknown parameter: 'size'." } },
        422,
      ],
      [
        'an unsupported query value',
        {
          errors: [
            { message: 'The query parameter [media.fields] is not one of [a]' },
          ],
        },
        400,
      ],
    ])('reports %s', (_name, data, status) => {
      expect(
        buildLoggedErrorReport({
          message: 'Provider call failed',
          trace: rejected(data, status),
        })?.fingerprint[0],
      ).toBe('provider-request-malformed');
    });

    it.each([
      [
        'an object the account cannot read',
        {
          error: {
            code: 100,
            error_subcode: 33,
            message: "Object with ID '1' does not exist",
          },
        },
        400,
      ],
      [
        'a bad customer token',
        { error: { code: 190, message: 'Malformed access token' } },
        400,
      ],
      [
        'customer text echoed outside the provider message',
        { caption: 'syntax error', error: { message: 'Caption is too long' } },
        400,
      ],
      [
        'a malformed complaint on a forbidden account',
        { error: { message: 'Unknown parameter: x' } },
        403,
      ],
    ])('keeps %s quiet', (_name, data, status) => {
      expect(
        buildLoggedErrorReport({
          message: 'Provider call failed',
          trace: rejected(data, status),
        }),
      ).toBeNull();
    });
  });

  describe('provider balance failures', () => {
    const balanceError = (
      failure: 'insufficient-credit' | 'throttled' | 'low-balance',
    ) =>
      Object.assign(new Error('Replicate refused the request'), {
        providerBalance: { failure, provider: 'replicate' },
      });

    it.each([
      ['insufficient-credit', 'ReplicateService runModel failed'],
      ['throttled', 'ReplicateService runVideo failed'],
      ['low-balance', 'Platform provider balance is low'],
    ] as const)(
      'groups a %s refusal into one issue per provider, whichever call site logged it',
      (failure, message) => {
        const report = buildLoggedErrorReport({
          message,
          trace: balanceError(failure),
        });

        expect(report?.fingerprint).toEqual(['provider-balance', 'replicate']);
        expect(report?.tags).toMatchObject({
          provider: 'replicate',
          providerBalance: failure,
        });
      },
    );

    it('reads the failure from the error field of a log context too', () => {
      const report = buildLoggedErrorReport({
        message: 'Image generation failed',
        trace: { error: balanceError('insufficient-credit') },
      });

      expect(report?.fingerprint).toEqual(['provider-balance', 'replicate']);
    });

    it('keeps an ordinary failure on its own message fingerprint', () => {
      const report = buildLoggedErrorReport({
        message: 'ReplicateService runModel failed',
        trace: new Error('socket hang up'),
      });

      expect(report?.fingerprint).toEqual([
        'logger.error',
        'ReplicateService runModel failed',
      ]);
      expect(report?.tags).not.toHaveProperty('provider');
    });

    it('finds the balance failure a client-facing error wraps', () => {
      const refusal = Object.assign(new Error('no credit'), {
        providerBalance: { failure: 'insufficient-credit', provider: 'fal' },
      });
      const report = buildLoggedErrorReport({
        message: 'Video failed',
        trace: new Error('job video-1', {
          cause: new Error('Provider out of credit', { cause: refusal }),
        }),
      });
      expect(report?.fingerprint).toEqual(['provider-balance', 'fal']);
    });

    it('ignores a malformed providerBalance', () => {
      const report = buildLoggedErrorReport({
        message: 'ReplicateService runModel failed',
        trace: Object.assign(new Error('x'), {
          providerBalance: { failure: 'oops', provider: 'replicate' },
        }),
      });

      expect(report?.fingerprint?.[0]).toBe('logger.error');
    });
  });

  it.each([401, 402, 500, 503])(
    'still reports a provider %i (our key, our credits or their outage)',
    (status) => {
      expect(
        buildLoggedErrorReport({
          message: 'GoogleAdsService refreshToken failed',
          trace: upstreamError(status),
        }),
      ).not.toBeNull();
    },
  );

  it('groups by normalised message and tags the service', () => {
    const trace = new Error('401 Unauthorized');

    const report = buildLoggedErrorReport({
      context: { operation: 'getTrends', service: 'TwitterService' },
      message: 'TwitterService getTrends failed',
      trace,
    });

    expect(report).toEqual({
      error: trace,
      extra: {
        loggedMessage: 'TwitterService getTrends failed',
        operation: 'getTrends',
        service: 'TwitterService',
      },
      fingerprint: ['logger.error', 'TwitterService getTrends failed'],
      tags: {
        operation: 'getTrends',
        service: 'TwitterService',
        source: 'logger.error',
      },
    });
  });

  it('wraps a message-only error so Sentry still gets an exception', () => {
    const report = buildLoggedErrorReport({ message: 'Queue stalled' });

    expect(report?.error.message).toBe('Queue stalled');
  });

  it('keeps the serialised provider error in the event extras', () => {
    const report = buildLoggedErrorReport({
      errorData: { code: 401, data: { title: 'Unauthorized' } },
      message: 'getTrends failed',
    });

    expect(report?.extra).toEqual({
      loggedError: { code: 401, data: { title: 'Unauthorized' } },
      loggedMessage: 'getTrends failed',
    });
  });

  it('does not report expected client errors', () => {
    expect(
      buildLoggedErrorReport({
        message: 'Bad input',
        trace: new BadRequestException('Bad input'),
      }),
    ).toBeNull();
  });

  it.each([
    ['a 404', new NotFoundException('Article'), false],
    ['a 400', new BadRequestException('Bad input'), false],
    ['a 500', new InternalServerErrorException('Broke'), true],
    ['a plain Error', new Error('Broke'), true],
  ])(
    'reports %s logged as the error field of the context: %s',
    (_name, error, isReported) => {
      const report = buildLoggedErrorReport({
        message: 'ArticlesService update failed',
        trace: { error, id: 'article-1' },
      });

      expect(report !== null).toBe(isReported);
    },
  );

  it('does not report what the exception handler already sends', () => {
    expect(
      buildLoggedErrorReport({
        context: { service: 'ExceptionsHandler' },
        message: 'boom',
        trace: new Error('boom'),
      }),
    ).toBeNull();
  });
});

describe('SentryReportThrottle', () => {
  it('lets one message through per window and a different one at once', () => {
    const throttle = new SentryReportThrottle();
    const first = ['logger.error', 'A'];

    expect([
      throttle.shouldReport(first, 0),
      throttle.shouldReport(first, 1000),
      throttle.shouldReport(['logger.error', 'B'], 1000),
      throttle.shouldReport(first, SENTRY_REPORT_THROTTLE_MS),
    ]).toEqual([true, false, true, true]);
  });
});
