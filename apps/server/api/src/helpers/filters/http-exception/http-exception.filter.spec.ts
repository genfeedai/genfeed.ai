import { reportScheduleRefusals } from '@api/collections/posts/services/post-schedule-refusal.util';
import { PublishingPaymentRequiredException } from '@api/exceptions/business-logic.exception';
import { BrandedGenerationBlockedException } from '@api/helpers/exceptions/branded-generation-blocked/branded-generation-blocked.exception';
import { ClientClosedRequestException } from '@api/helpers/exceptions/client-closed-request/client-closed-request.exception';
import { PersistedVideoGenerationException } from '@api/helpers/exceptions/persisted-video-generation/persisted-video-generation.exception';
import { ResearchScanLimitReachedException } from '@api/helpers/exceptions/research-scan-limit/research-scan-limit.exception';
import { WorkflowMissingInputException } from '@api/helpers/exceptions/workflow-missing-input/workflow-missing-input.exception';
import { HttpExceptionFilter } from '@api/helpers/filters/http-exception/http-exception.filter';
import { FalOutOfCreditError } from '@api/services/integrations/fal/errors/fal-out-of-credit.error';
import { CredentialPlatform } from '@genfeedai/contracts';
import { runWithWideEvent } from '@libs/logger/wide-event/wide-event.context';
import { startWideEvent } from '@libs/logger/wide-event/wide-event.lifecycle';
import {
  type ArgumentsHost,
  BadRequestException,
  HttpException,
  HttpStatus,
} from '@nestjs/common';

/** What was reported to Sentry, with its grouping. */
const reported = vi.hoisted(
  () => [] as Array<{ error: unknown; fingerprint?: string[] }>,
);
vi.mock('@sentry/nestjs', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@sentry/nestjs')>()),
  captureException: (error: unknown, hint?: { fingerprint?: string[] }) => {
    reported.push({ error, ...hint });
  },
}));

type JsonApiError = Record<string, unknown> & {
  meta?: Record<string, unknown>;
};

/** The HTTP answer, wide event and Sentry reports one exception leads to. */
function answer(
  exception: unknown,
  { environment = 'production', path = '/v1/posts' } = {},
) {
  const sent = { body: undefined as unknown, status: 0 };
  const response = {
    json: (body: unknown) => {
      // What the client parses, not the object the filter built.
      sent.body = JSON.parse(JSON.stringify(body));
      return response;
    },
    setHeader: () => response,
    status: (status: number) => {
      sent.status = status;
      return response;
    },
  };
  const filter = new HttpExceptionFilter(
    { warn: () => undefined } as never,
    {
      get: (key: string) =>
        key === 'SENTRY_ENVIRONMENT' ? environment : undefined,
    } as never,
  );
  const { event } = startWideEvent({
    identity: { service: 'api' },
    kind: 'http',
    requestId: 'req-1',
    trace: { spanId: 'span-1', traceId: 'trace-1' },
  });
  runWithWideEvent(event, () =>
    filter.catch(
      exception as HttpException,
      {
        switchToHttp: () => ({
          getRequest: () => ({ headers: {}, originalUrl: path, path }),
          getResponse: () => response,
        }),
      } as unknown as ArgumentsHost,
    ),
  );
  const { errors = [] } = sent.body as { errors?: JsonApiError[] };
  return { ...sent, error: errors[0], errors, event };
}

describe('HttpExceptionFilter', () => {
  it('names the refused and scheduled channels in the JSON:API detail, preserving the approval rule', () => {
    const error = new HttpException(
      {
        code: 'youtube_member_approval_required',
        message: 'A member must approve this post.',
      },
      403,
    );
    expect(() =>
      reportScheduleRefusals([{ targetId: 'a', error }], {
        release: {
          id: 'r',
          targets: [
            {
              id: 'a',
              platform: CredentialPlatform.YOUTUBE,
              credentialId: 'yt',
            },
            {
              id: 'b',
              platform: CredentialPlatform.TWITTER,
              credentialId: 'x',
            },
          ],
        },
        mode: 'scheduled',
        approvedIds: ['b'],
      }),
    ).toThrow(/YouTube.*member.*X is still scheduled.*Do not send/);
    expect(answer(error)).toMatchObject({
      status: 403,
      error: {
        code: 'youtube_member_approval_required',
        detail: expect.stringMatching(
          /YouTube.*member.*X is still scheduled.*Do not send/,
        ),
        meta: {
          approvedTargetIds: ['b'],
          refusedTargets: [
            { targetId: 'a', reason: 'A member must approve this post.' },
          ],
        },
      },
    });
  });
  it('names the release a refusal left paused, with only its held posts (#15179)', () => {
    const error = new HttpException({ detail: 'Held for review.' }, 409);
    expect(() =>
      reportScheduleRefusals([{ targetId: 'a', error }], {
        approvedIds: [],
        linkScope: { brandSlug: 'main', organizationSlug: 'acme' },
        mode: 'scheduled',
        release: {
          id: 'r',
          targets: [
            {
              id: 'a',
              platform: CredentialPlatform.TWITTER,
              credentialId: 'x',
            },
          ],
        },
      }),
    ).toThrow(error);
    expect(answer(error)).toMatchObject({
      status: 409,
      error: {
        meta: {
          heldRelease: {
            brandSlug: 'main',
            organizationSlug: 'acme',
            releaseId: 'r',
            targets: [
              {
                credentialId: 'x',
                platform: 'twitter',
                reason: 'Held for review.',
                targetId: 'a',
              },
            ],
          },
        },
      },
    });
  });
  it('keeps individual schedule refusals on the wire without changing the first status', () => {
    const error = new HttpException('Needs member approval.', 403);
    expect(() =>
      reportScheduleRefusals([
        { targetId: 'a', error },
        { targetId: 'b', error: new HttpException('Video too long.', 422) },
      ]),
    ).toThrow(error);
    expect(answer(error)).toMatchObject({
      status: 403,
      error: {
        meta: {
          refusedTargets: [
            { targetId: 'a', reason: 'Needs member approval.' },
            { targetId: 'b', reason: 'Video too long.' },
          ],
        },
      },
    });
  });

  beforeEach(() => {
    reported.length = 0;
  });

  it.each([
    [HttpStatus.BAD_REQUEST, false],
    [HttpStatus.UNAUTHORIZED, false],
    [HttpStatus.FORBIDDEN, false],
    [HttpStatus.NOT_FOUND, false],
    [HttpStatus.CONFLICT, false],
    [HttpStatus.UNPROCESSABLE_ENTITY, false],
    [HttpStatus.TOO_MANY_REQUESTS, false],
    [HttpStatus.INTERNAL_SERVER_ERROR, true],
    [HttpStatus.BAD_GATEWAY, true],
    [HttpStatus.SERVICE_UNAVAILABLE, true],
  ])(
    'answers %i in JSON:API form and reports it to Sentry: %s',
    (status, isReported) => {
      const exception = new HttpException('Something is wrong', status);

      const { body, event, ...sent } = answer(exception);

      expect(sent.status).toBe(status);
      expect(body).toEqual({
        errors: [
          {
            code: String(status),
            detail: 'Something is wrong',
            source: { pointer: '/v1/posts' },
            status: String(status),
            title: 'HTTP Exception',
          },
        ],
      });
      expect(event.error).toMatchObject({
        message: 'Something is wrong',
        status,
        type: 'HttpException',
      });
      expect(reported).toEqual(isReported ? [{ error: exception }] : []);
    },
  );

  describe('a refused checkout', () => {
    const path = '/v1/services/stripe/checkout';
    const belowMinimum = () =>
      new BadRequestException({
        errors: [
          {
            constraints: { min: 'quantity must not be less than 1000' },
            property: 'quantity',
          },
        ],
        message: 'Validation failed',
      });

    it.each([path, '/v1/services/stripe/credits/checkout'])(
      'is reported to Sentry with the refused fields: %s',
      (checkoutPath) => {
        const exception = belowMinimum();

        expect(answer(exception, { path: checkoutPath }).status).toBe(400);
        expect(reported).toEqual([
          {
            error: exception,
            extra: {
              detail: 'Validation failed',
              fieldErrors: [
                {
                  field: 'quantity',
                  message: 'quantity must not be less than 1000',
                },
              ],
            },
            fingerprint: ['checkout-refused', '400', 'quantity'],
            tags: { flow: 'checkout' },
          },
        ]);
      },
    );

    it.each([401, 403, 429])('stays out of Sentry when answered %i', (code) => {
      answer(new HttpException('Refused', code), { path });

      expect(reported).toEqual([]);
    });

    it('stays out of Sentry in development and on other addresses', () => {
      answer(belowMinimum(), { environment: 'development', path });
      answer(belowMinimum(), { path: '/v1/services/stripe/portal' });

      expect(reported).toEqual([]);
    });
  });

  it('keeps a server error out of Sentry in development, and on the wide event', () => {
    const { event } = answer(new HttpException('Development error', 500), {
      environment: 'development',
    });

    expect(event.error).toMatchObject({
      message: 'Development error',
      status: 500,
    });
    expect(reported).toEqual([]);
  });

  it('answers a client-closed download with its stage and no Sentry event (API-GENFEED-AI-91)', () => {
    const { event, status } = answer(
      new ClientClosedRequestException('awaiting-upstream'),
    );

    expect(status).toBe(499);
    expect(event.error).toMatchObject({ status: 499 });
    expect(reported).toEqual([]);
  });

  it('names an empty fal account and groups it into one Sentry issue', () => {
    const exception = PersistedVideoGenerationException.from(
      new FalOutOfCreditError({ isCustomerKey: false }),
      ['saved'],
    );

    expect(answer(exception).error).toMatchObject({
      detail:
        'fal reported insufficient credit for this request. This is not about your Genfeed credits. Try another model.',
      status: '502',
      title: 'Provider out of credit',
    });
    expect(reported).toMatchObject([
      { error: exception, fingerprint: ['provider-balance', 'fal'] },
    ]);
  });

  it('answers an OAuth address in the form OAuth clients read', () => {
    const { body } = answer(new HttpException('Bad token request', 400), {
      path: '/v1/oauth/token',
    });

    expect(body).toEqual({
      error: 'invalid_request',
      error_description: 'Bad token request',
    });
  });

  describe('the words of the answer', () => {
    it.each<[string, Record<string, unknown>, JsonApiError]>([
      [
        'its own title, detail and source',
        {
          detail: 'Email format is invalid',
          source: { pointer: '/data/attributes/email' },
          title: 'Validation Error',
        },
        {
          code: '422',
          detail: 'Email format is invalid',
          source: { pointer: '/data/attributes/email' },
          title: 'Validation Error',
        },
      ],
      [
        'its own stable code (#5080)',
        {
          code: 'BRAND_SCRAPE_INVALID_URL',
          detail: 'That is not a valid URL',
          title: 'Invalid URL',
        },
        {
          code: 'BRAND_SCRAPE_INVALID_URL',
          detail: 'That is not a valid URL',
          title: 'Invalid URL',
        },
      ],
      [
        'the message when there is no detail',
        { errors: ['Field is required'], message: 'Validation failed' },
        { code: '422', detail: 'Validation failed', title: 'HttpException' },
      ],
      [
        'every message of a list',
        {
          error: 'Bad Request',
          message: ['name must be a string', 'email must be an email'],
        },
        {
          detail: 'name must be a string; email must be an email',
          title: 'Bad Request',
        },
      ],
    ])('uses %s', (_label, response, expected) => {
      expect(answer(new HttpException(response, 422)).error).toMatchObject({
        ...expected,
        status: '422',
      });
    });

    it('stays readable when the exception says nothing', () => {
      expect(
        answer(new HttpException(null as unknown as string, 500)).error,
      ).toMatchObject({ detail: 'An error occurred', status: '500' });
    });
  });

  describe('field errors', () => {
    const field = (name: string, detail: string) => ({
      code: '400',
      detail,
      source: { pointer: `/${name}` },
      status: '400',
      title: 'Validation failed',
    });

    it('answers one error per field from the validation pipe', () => {
      const { errors } = answer(
        new HttpException(
          {
            errors: [
              {
                constraints: {
                  isString: 'prompt must be a string',
                  maxLength: 'prompt is too long',
                },
                property: 'prompt',
              },
              { constraints: {}, property: 'ignored' },
              {
                constraints: { isInt: 'count must be whole' },
                property: 'count',
              },
            ],
            message: 'Validation failed',
          },
          400,
        ),
      );

      expect(errors).toEqual([
        field('prompt', 'prompt must be a string; prompt is too long'),
        field('count', 'count must be whole'),
      ]);
    });

    it('places the saved videos only on the first field error', () => {
      const { errors } = answer(
        PersistedVideoGenerationException.from(
          new HttpException(
            {
              validationErrors: [
                { field: 'text', message: 'Required' },
                { field: 'model', message: 'Required' },
              ],
            },
            400,
          ),
          ['saved'],
        ),
      );

      expect(errors).toEqual([
        {
          ...field('text', 'Required'),
          meta: { persistedVideoIngredientIds: ['saved'] },
        },
        field('model', 'Required'),
      ]);
    });
  });

  describe('what never leaves the server', () => {
    it('a key in the request address', () => {
      expect(
        answer(new HttpException('Missing', 404), {
          path: '/v1/public/events/orders/kQzNwXyRtPbLmVcD',
        }).error?.source,
      ).toEqual({ pointer: '/v1/public/events/orders/[REDACTED]' });
    });

    it('the stack trace, and anything else on the response body', () => {
      const exception = new HttpException(
        {
          apiKey: 'sk-secret-api-key',
          message: 'Authentication failed',
          meta: { arbitrary: 'private' },
          password: 'user-password-123',
        },
        500,
      );
      exception.stack = 'Error: Test\n    at /app/src/secret/file.js:123:45';

      expect(answer(exception).body).toEqual({
        errors: [
          {
            code: '500',
            detail: 'Authentication failed',
            source: { pointer: '/v1/posts' },
            status: '500',
            title: 'HttpException',
          },
        ],
      });
    });
  });

  describe('details only a typed exception may add', () => {
    it.each<[string, HttpException, JsonApiError]>([
      [
        'the videos that were saved',
        PersistedVideoGenerationException.from(
          new HttpException(
            {
              code: 'VIDEO_INPUT',
              detail: 'Review input',
              meta: { arbitrary: 'private' },
            },
            422,
          ),
          ['saved'],
        ) as HttpException,
        {
          code: 'VIDEO_INPUT',
          detail: 'Review input',
          meta: { persistedVideoIngredientIds: ['saved'] },
          status: '422',
        },
      ],
      [
        'the receipt of a stopped branded generation',
        new BrandedGenerationBlockedException(
          422,
          'channel_limit_exceeded',
          'receipt-1',
        ),
        {
          code: 'channel_limit_exceeded',
          detail: 'Branded generation stopped: channel_limit_exceeded',
          meta: { brandedGenerationReceiptId: 'receipt-1' },
          status: '422',
        },
      ],
      [
        'when the next scan opens',
        new ResearchScanLimitReachedException({
          hasPlan: false,
          library: 'ads',
          limit: { maxScans: 1, windowMs: 604_800_000 },
          nextAvailableAt: new Date('2026-12-04T10:00:00.000Z'),
        }),
        {
          code: 'research_scan_limit_reached',
          meta: {
            hasPlan: false,
            maxScans: 1,
            nextAvailableAtMs: Date.parse('2026-12-04T10:00:00.000Z'),
            windowMs: 604_800_000,
          },
          status: '429',
          title: 'Scan limit reached',
        },
      ],
      [
        'every missing workflow input',
        new WorkflowMissingInputException([
          { label: 'Visual angle', name: 'visualAngle', type: 'text' },
          { label: 'Visual style', name: 'visualStyle', type: 'text' },
        ]),
        {
          code: 'WORKFLOW_MISSING_INPUT',
          detail: 'Missing required workflow inputs: visualAngle, visualStyle',
          meta: {
            missingInputs: [
              { label: 'Visual angle', name: 'visualAngle', type: 'text' },
              { label: 'Visual style', name: 'visualStyle', type: 'text' },
            ],
          },
          status: '400',
        },
      ],
      [
        'where an unpaid organization pays',
        new PublishingPaymentRequiredException('acme'),
        {
          code: 'publishing_payment_required',
          meta: {
            upgradeUrl:
              'https://app.genfeed.ai/onboarding/plans?organization=acme',
          },
          status: '402',
        },
      ],
    ])('%s', (_label, exception, expected) => {
      const { error } = answer(exception);
      expect(error).toMatchObject(expected);
      expect(error?.meta).toEqual(expected.meta);

      // The same details on an ordinary exception are not passed on.
      const forged = new HttpException(
        { code: expected.code, meta: expected.meta },
        exception.getStatus(),
      );
      expect(answer(forged).error).not.toHaveProperty('meta');
    });
  });
});
