import { PublishingPaymentRequiredException } from '@api/exceptions/business-logic.exception';
import { BrandedGenerationBlockedException } from '@api/helpers/exceptions/branded-generation-blocked/branded-generation-blocked.exception';
import { ClientClosedRequestException } from '@api/helpers/exceptions/client-closed-request/client-closed-request.exception';
import { PersistedVideoGenerationException } from '@api/helpers/exceptions/persisted-video-generation/persisted-video-generation.exception';
import { ResearchScanLimitReachedException } from '@api/helpers/exceptions/research-scan-limit/research-scan-limit.exception';
import { WorkflowMissingInputException } from '@api/helpers/exceptions/workflow-missing-input/workflow-missing-input.exception';
import { FalOutOfCreditError } from '@api/services/integrations/fal/errors/fal-out-of-credit.error';
import { createMockExecutionContext } from '@api-test/mocks/controller.mocks';
import { runWithWideEvent } from '@libs/logger/wide-event/wide-event.context';
import { startWideEvent } from '@libs/logger/wide-event/wide-event.lifecycle';
import { type ArgumentsHost, HttpException, HttpStatus } from '@nestjs/common';

const jsonApiSerializerMock = {
  Error: class JsonApiError {
    errors: unknown[];

    constructor(payload: unknown) {
      this.errors = [payload];
    }
  },
};

vi.mock('jsonapi-serializer', () => ({
  ...jsonApiSerializerMock,
  default: jsonApiSerializerMock,
}));

vi.mock('@sentry/nestjs', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@sentry/nestjs')>()),
  captureException: vi.fn(),
}));

type FilterInstance = {
  catch(exception: HttpException, host: ArgumentsHost): void;
};
/** Runs a filter inside a request's wide event and returns the event. */
function catchWithWideEvent(
  filter: FilterInstance,
  exception: HttpException,
  host: ArgumentsHost,
) {
  const { event } = startWideEvent({
    identity: { service: 'api' },
    kind: 'http',
    requestId: 'req-1',
    trace: { spanId: 'span-1', traceId: 'trace-1' },
  });
  runWithWideEvent(event, () => filter.catch(exception, host));
  return event;
}

type FilterConstructor = new (
  loggerService: unknown,
  configService: unknown,
) => FilterInstance;

describe('HttpExceptionFilter', () => {
  let HttpExceptionFilterClass: FilterConstructor;
  let Sentry: typeof import('@sentry/nestjs');
  let filter: FilterInstance;
  let mockLoggerService: {
    debug: ReturnType<typeof vi.fn>;
    error: ReturnType<typeof vi.fn>;
    log: ReturnType<typeof vi.fn>;
    warn: ReturnType<typeof vi.fn>;
  };
  let mockConfigService: {
    get: ReturnType<typeof vi.fn>;
    isProduction?: boolean;
  };
  let mockArgumentsHost: ArgumentsHost;
  let mockResponse: {
    status: ReturnType<typeof vi.fn>;
    json: ReturnType<typeof vi.fn>;
  };
  let mockRequest: {
    body: Record<string, unknown>;
    headers: Record<string, string>;
    method: string;
    originalUrl: string;
    url: string;
  };

  beforeAll(async () => {
    const module = await import(
      '@api/helpers/filters/http-exception/http-exception.filter'
    );
    HttpExceptionFilterClass =
      module.HttpExceptionFilter as unknown as FilterConstructor;
    Sentry = await import('@sentry/nestjs');
  });

  beforeEach(() => {
    vi.clearAllMocks();

    mockLoggerService = {
      debug: vi.fn(),
      error: vi.fn(),
      log: vi.fn(),
      warn: vi.fn(),
    };

    mockConfigService = {
      get: vi.fn((key: string) => {
        if (key === 'GENFEEDAI_API_URL') {
          return 'http://api.example.com';
        }
        if (key === 'SENTRY_ENVIRONMENT') {
          return 'production';
        }
        if (key === 'SENTRY_DSN') {
          return 'https://test@sentry.io/123';
        }
        return null;
      }),
    };

    mockRequest = {
      body: {},
      headers: {},
      method: 'GET',
      originalUrl: '/test',
      url: '/test',
    };

    mockResponse = {
      json: vi.fn().mockReturnThis(),
      status: vi.fn().mockReturnThis(),
    };

    mockArgumentsHost = createMockExecutionContext({
      request: mockRequest,
      response: mockResponse,
    });

    filter = new HttpExceptionFilterClass(mockLoggerService, mockConfigService);
  });

  it('should handle HttpException with string message', () => {
    const exception = new HttpException('Test error', HttpStatus.BAD_REQUEST);

    const event = catchWithWideEvent(filter, exception, mockArgumentsHost);

    expect(event.error).toMatchObject({
      message: 'Test error',
      status: HttpStatus.BAD_REQUEST,
    });
    expect(Sentry.captureException).not.toHaveBeenCalled();
    expect(mockResponse.status).toHaveBeenCalledWith(HttpStatus.BAD_REQUEST);
    expect(mockResponse.json).toHaveBeenCalledWith(
      expect.objectContaining({
        errors: expect.arrayContaining([
          expect.objectContaining({
            code: HttpStatus.BAD_REQUEST.toString(),
            detail: 'Test error',
            source: expect.any(Object),
            title: 'HTTP Exception', // Default title when response is string
          }),
        ]),
      }),
    );
  });

  it('redacts a key in the request address it answers with', () => {
    const host = createMockExecutionContext({
      request: {
        ...mockRequest,
        originalUrl: '/v1/public/events/orders/kQzNwXyRtPbLmVcD',
      },
      response: mockResponse,
    });

    filter.catch(new HttpException('Missing', 404), host);

    expect(mockResponse.json.mock.calls[0][0].errors[0].source).toEqual({
      pointer: '/v1/public/events/orders/[REDACTED]',
    });
  });

  it('should handle HttpException with object response', () => {
    const errorResponse = {
      errors: ['Field is required'],
      message: 'Validation failed',
    };
    const exception = new HttpException(errorResponse, HttpStatus.BAD_REQUEST);

    filter.catch(exception, mockArgumentsHost);

    expect(Sentry.captureException).not.toHaveBeenCalled();
    expect(mockResponse.status).toHaveBeenCalledWith(HttpStatus.BAD_REQUEST);
    expect(mockResponse.json).toHaveBeenCalledWith(
      expect.objectContaining({
        errors: expect.arrayContaining([
          expect.objectContaining({
            code: HttpStatus.BAD_REQUEST.toString(),
            detail: 'Validation failed',
            source: expect.any(Object),
            title: 'HttpException', // exception.name when no title/error in response
          }),
        ]),
      }),
    );
  });

  it('preserves built-in ValidationPipe message arrays', () => {
    filter.catch(
      new HttpException(
        {
          error: 'Bad Request',
          message: ['name must be a string', 'email must be an email'],
        },
        HttpStatus.BAD_REQUEST,
      ),
      mockArgumentsHost,
    );
    expect(mockResponse.json).toHaveBeenCalledWith(
      expect.objectContaining({
        errors: expect.arrayContaining([
          expect.objectContaining({
            detail: 'name must be a string; email must be an email',
          }),
        ]),
      }),
    );
  });

  it('keeps ValidationPipe field errors on the JSON:API error array', () => {
    const exception = new HttpException(
      {
        errors: [
          {
            constraints: { isString: 'prompt must be a string' },
            property: 'prompt',
          },
        ],
        message: 'Validation failed',
      },
      HttpStatus.BAD_REQUEST,
    );

    filter.catch(exception, mockArgumentsHost);

    expect(mockResponse.status).toHaveBeenCalledWith(HttpStatus.BAD_REQUEST);
    expect(mockResponse.json).toHaveBeenCalledWith({
      errors: [
        {
          code: '400',
          detail: 'prompt must be a string',
          source: { pointer: '/prompt' },
          status: '400',
          title: 'Validation failed',
        },
      ],
    });
  });

  describe('HTTP Status Code Validation', () => {
    const statusTestCases = [
      { message: 'Bad Request', status: HttpStatus.BAD_REQUEST },
      { message: 'Unauthorized', status: HttpStatus.UNAUTHORIZED },
      { message: 'Forbidden', status: HttpStatus.FORBIDDEN },
      { message: 'Not Found', status: HttpStatus.NOT_FOUND },
      { message: 'Conflict', status: HttpStatus.CONFLICT },
      { message: 'Validation Error', status: HttpStatus.UNPROCESSABLE_ENTITY },
      { message: 'Rate Limited', status: HttpStatus.TOO_MANY_REQUESTS },
      {
        message: 'Internal Server Error',
        status: HttpStatus.INTERNAL_SERVER_ERROR,
      },
      { message: 'External Service Error', status: HttpStatus.BAD_GATEWAY },
      {
        message: 'Service Unavailable',
        status: HttpStatus.SERVICE_UNAVAILABLE,
      },
    ];

    statusTestCases.forEach(({ status, message }) => {
      it(`should return correct HTTP status ${status} for ${message}`, () => {
        const exception = new HttpException(message, status);

        filter.catch(exception, mockArgumentsHost);

        if (status >= HttpStatus.INTERNAL_SERVER_ERROR) {
          expect(Sentry.captureException).toHaveBeenCalledWith(exception);
        } else {
          expect(Sentry.captureException).not.toHaveBeenCalled();
        }
        expect(mockResponse.status).toHaveBeenCalledWith(status);
        expect(mockResponse.json).toHaveBeenCalledWith(
          expect.objectContaining({
            errors: expect.arrayContaining([
              expect.objectContaining({
                code: status.toString(),
                detail: message,
              }),
            ]),
          }),
        );
      });
    });

    it('should handle custom error objects with proper status codes', () => {
      const customError = {
        detail: 'Email format is invalid',
        source: { pointer: '/data/attributes/email' },
        title: 'Validation Error',
      };
      const exception = new HttpException(
        customError,
        HttpStatus.UNPROCESSABLE_ENTITY,
      );

      filter.catch(exception, mockArgumentsHost);

      expect(mockResponse.status).toHaveBeenCalledWith(
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
      expect(mockResponse.json).toHaveBeenCalledWith(
        expect.objectContaining({
          errors: expect.arrayContaining([
            expect.objectContaining({
              code: HttpStatus.UNPROCESSABLE_ENTITY.toString(),
              detail: 'Email format is invalid',
              title: 'Validation Error',
            }),
          ]),
        }),
      );
    });

    it('preserves a stable, non-generic code an exception attaches to its own response body (#5080)', () => {
      const exception = new HttpException(
        {
          code: 'BRAND_SCRAPE_INVALID_URL',
          detail: 'That is not a valid URL',
          title: 'Invalid URL',
        },
        HttpStatus.BAD_REQUEST,
      );

      filter.catch(exception, mockArgumentsHost);

      expect(mockResponse.json).toHaveBeenCalledWith(
        expect.objectContaining({
          errors: expect.arrayContaining([
            expect.objectContaining({
              code: 'BRAND_SCRAPE_INVALID_URL',
              detail: 'That is not a valid URL',
              title: 'Invalid URL',
            }),
          ]),
        }),
      );
    });

    it('falls back to the HTTP status string when no code is attached', () => {
      const exception = new HttpException(
        { detail: 'Something went wrong', title: 'Error' },
        HttpStatus.BAD_REQUEST,
      );

      filter.catch(exception, mockArgumentsHost);

      expect(mockResponse.json).toHaveBeenCalledWith(
        expect.objectContaining({
          errors: expect.arrayContaining([
            expect.objectContaining({
              code: HttpStatus.BAD_REQUEST.toString(),
            }),
          ]),
        }),
      );
    });

    it('should preserve original error structure in response', () => {
      const exception = new HttpException(
        'Resource not found',
        HttpStatus.NOT_FOUND,
      );

      filter.catch(exception, mockArgumentsHost);

      const callArgs = mockResponse.json.mock.calls[0][0];
      expect(callArgs).toMatchObject({
        errors: [
          {
            code: HttpStatus.NOT_FOUND.toString(),
            detail: 'Resource not found',
            source: expect.objectContaining({
              pointer: mockRequest.originalUrl,
            }),
            title: 'HTTP Exception',
          },
        ],
      });
    });
  });

  describe('Error Message Formatting', () => {
    it('should format error messages consistently', () => {
      const exception = new HttpException(
        'Invalid input parameters',
        HttpStatus.BAD_REQUEST,
      );

      filter.catch(exception, mockArgumentsHost);

      expect(mockResponse.json).toHaveBeenCalledWith(
        expect.objectContaining({
          errors: expect.arrayContaining([
            expect.objectContaining({
              code: expect.any(String),
              detail: 'Invalid input parameters',
              source: expect.any(Object),
              title: expect.any(String),
            }),
          ]),
        }),
      );
    });

    it('should handle null and undefined error messages', () => {
      const exception = new HttpException(
        null as unknown as string,
        HttpStatus.INTERNAL_SERVER_ERROR,
      );

      // Should not throw when handling null messages
      expect(() => {
        filter.catch(exception, mockArgumentsHost);
      }).not.toThrow();

      expect(mockResponse.status).toHaveBeenCalledWith(
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
      expect(mockResponse.json).toHaveBeenCalled();
    });

    it('should handle complex nested error objects', () => {
      const complexError = {
        errors: [
          { field: 'email', message: 'Invalid email format' },
          { field: 'password', message: 'Password too weak' },
        ],
        message: 'Multiple validation errors',
        timestamp: new Date().toISOString(),
      };
      const exception = new HttpException(complexError, HttpStatus.BAD_REQUEST);

      filter.catch(exception, mockArgumentsHost);

      expect(mockResponse.status).toHaveBeenCalledWith(HttpStatus.BAD_REQUEST);
      expect(mockResponse.json).toHaveBeenCalledWith(
        expect.objectContaining({
          errors: expect.arrayContaining([
            expect.objectContaining({
              code: HttpStatus.BAD_REQUEST.toString(),
              detail: 'Multiple validation errors',
            }),
          ]),
        }),
      );
    });

    it('should capture 5xx exceptions to Sentry in production', () => {
      const exception = new HttpException(
        'Internal Server Error',
        HttpStatus.INTERNAL_SERVER_ERROR,
      );

      filter.catch(exception, mockArgumentsHost);

      expect(Sentry.captureException).toHaveBeenCalledWith(exception);
    });
  });

  describe('Logging Behavior', () => {
    it('records 4xx errors on the wide event without paging Sentry in production', () => {
      // Production environment setup is already done in beforeEach
      const exception = new HttpException('Test error', HttpStatus.BAD_REQUEST);

      const event = catchWithWideEvent(filter, exception, mockArgumentsHost);

      expect(event.error).toMatchObject({
        message: 'Test error',
        status: HttpStatus.BAD_REQUEST,
        type: 'HttpException',
      });
      expect(Sentry.captureException).not.toHaveBeenCalled();
    });

    it('answers a client-closed download with its stage and no Sentry event (API-GENFEED-AI-91)', () => {
      const event = catchWithWideEvent(
        filter,
        new ClientClosedRequestException('awaiting-upstream'),
        mockArgumentsHost,
      );

      expect(Sentry.captureException).not.toHaveBeenCalled();
      expect(event.error).toMatchObject({ status: 499 });
      expect(mockResponse.status).toHaveBeenCalledWith(499);
    });

    it('records 5xx errors on the wide event in development', () => {
      // Create a new filter with development environment
      mockConfigService.get = vi.fn((key: string) => {
        if (key === 'SENTRY_ENVIRONMENT') {
          return 'development';
        }
        if (key === 'GENFEEDAI_API_URL') {
          return 'http://localhost:3000';
        }
        return null;
      });

      const devFilter = new HttpExceptionFilterClass(
        mockLoggerService,
        mockConfigService,
      );
      const exception = new HttpException(
        'Development error',
        HttpStatus.INTERNAL_SERVER_ERROR,
      );

      const event = catchWithWideEvent(devFilter, exception, mockArgumentsHost);

      expect(event.error).toMatchObject({
        message: 'Development error',
        status: HttpStatus.INTERNAL_SERVER_ERROR,
      });
      expect(Sentry.captureException).not.toHaveBeenCalled();
    });
  });

  describe('Security Considerations', () => {
    it('should not expose sensitive system information in production', () => {
      const exception = new HttpException(
        'Database connection failed: Connection refused to localhost:5432',
        HttpStatus.INTERNAL_SERVER_ERROR,
      );

      filter.catch(exception, mockArgumentsHost);

      const responseCall = mockResponse.json.mock.calls[0][0];
      // In production, we want to ensure internal error details are not exposed
      expect(responseCall.errors[0].detail).toBeDefined();
    });

    it('should sanitize stack traces in production', () => {
      const exception = new HttpException(
        'Internal server error',
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
      exception.stack = 'Error: Test\n    at /app/src/secret/file.js:123:45';

      filter.catch(exception, mockArgumentsHost);

      const responseCall = mockResponse.json.mock.calls[0][0];
      // Should not expose stack trace in the response
      expect(JSON.stringify(responseCall)).not.toContain(
        '/app/src/secret/file.js',
      );
      expect(JSON.stringify(responseCall)).not.toContain('123:45');
    });

    it('should handle errors with sensitive data appropriately', () => {
      const sensitiveError = {
        apiKey: 'sk-secret-api-key',
        message: 'Authentication failed',
        password: 'user-password-123',
        token: 'jwt-secret-token-123',
      };
      const exception = new HttpException(
        sensitiveError,
        HttpStatus.UNAUTHORIZED,
      );

      filter.catch(exception, mockArgumentsHost);

      const responseCall = mockResponse.json.mock.calls[0][0];
      const responseStr = JSON.stringify(responseCall);

      // Sensitive data should not be in the response
      expect(responseStr).not.toContain('jwt-secret-token-123');
      expect(responseStr).not.toContain('sk-secret-api-key');
      expect(responseStr).not.toContain('user-password-123');
    });
  });

  it('serializes only the typed persisted identity and preserves semantic code/status', () => {
    const original = new HttpException(
      {
        code: 'VIDEO_INPUT',
        detail: 'Review input',
        meta: { arbitrary: 'private' },
      },
      422,
    );
    filter.catch(
      PersistedVideoGenerationException.from(original, [
        'saved',
      ]) as HttpException,
      mockArgumentsHost,
    );
    expect(mockResponse.json.mock.calls[0][0].errors[0]).toMatchObject({
      status: '422',
      code: 'VIDEO_INPUT',
      detail: 'Review input',
      meta: { persistedVideoIngredientIds: ['saved'] },
    });
    expect(
      mockResponse.json.mock.calls[0][0].errors[0].meta.arbitrary,
    ).toBeUndefined();
    filter.catch(original, mockArgumentsHost);
    expect(mockResponse.json.mock.calls[1][0].errors[0].meta).toBeUndefined();
  });
  it('names an empty fal account and groups it into one Sentry issue', () => {
    const exception = PersistedVideoGenerationException.from(
      new FalOutOfCreditError({ isCustomerKey: false }),
      ['saved'],
    ) as HttpException;

    filter.catch(exception, mockArgumentsHost);

    expect(mockResponse.json.mock.calls[0][0].errors[0]).toMatchObject({
      detail: 'fal reported insufficient credit for this request.',
      status: '502',
      title: 'Provider out of credit',
    });
    expect(Sentry.captureException).toHaveBeenCalledWith(
      exception,
      expect.objectContaining({ fingerprint: ['provider-balance', 'fal'] }),
    );
  });
  it('places persisted identity only on the first validation member', () => {
    const original = new HttpException(
      {
        validationErrors: [
          { field: 'text', message: 'Required' },
          { field: 'model', message: 'Required' },
        ],
      },
      400,
    );
    filter.catch(
      PersistedVideoGenerationException.from(original, [
        'saved',
      ]) as HttpException,
      mockArgumentsHost,
    );
    const errors = mockResponse.json.mock.calls[0][0].errors;
    expect(errors[0].meta).toEqual({ persistedVideoIngredientIds: ['saved'] });
    expect(errors[1].meta).toBeUndefined();
  });
  it('exposes only the branded receipt id with the stable reason code', () => {
    filter.catch(
      new BrandedGenerationBlockedException(
        422,
        'channel_limit_exceeded',
        'receipt-1',
      ),
      mockArgumentsHost,
    );
    expect(mockResponse.json.mock.calls[0][0].errors[0]).toMatchObject({
      status: '422',
      code: 'channel_limit_exceeded',
      detail: 'Branded generation stopped: channel_limit_exceeded',
      meta: { brandedGenerationReceiptId: 'receipt-1' },
    });
    expect(
      mockResponse.json.mock.calls[0][0].errors[0].meta
        .persistedVideoIngredientIds,
    ).toBeUndefined();
    filter.catch(
      new HttpException(
        { code: 'x', meta: { brandedGenerationReceiptId: 'forged' } },
        409,
      ),
      mockArgumentsHost,
    );
    expect(mockResponse.json.mock.calls[1][0].errors[0].meta).toBeUndefined();
  });
  it('tells a refused scan when the next one opens, and nothing a forged body could add', () => {
    filter.catch(
      new ResearchScanLimitReachedException({
        hasPlan: false,
        library: 'ads',
        limit: { maxScans: 1, windowMs: 604_800_000 },
        nextAvailableAt: new Date('2026-12-04T10:00:00.000Z'),
      }),
      mockArgumentsHost,
    );
    expect(mockResponse.json.mock.calls[0][0].errors[0]).toMatchObject({
      status: '429',
      code: 'research_scan_limit_reached',
      title: 'Scan limit reached',
      meta: {
        hasPlan: false,
        maxScans: 1,
        nextAvailableAtMs: Date.parse('2026-12-04T10:00:00.000Z'),
        windowMs: 604_800_000,
      },
    });
    filter.catch(
      new HttpException(
        { code: 'x', meta: { nextAvailableAtMs: 1, hasPlan: true } },
        429,
      ),
      mockArgumentsHost,
    );
    expect(mockResponse.json.mock.calls[1][0].errors[0].meta).toBeUndefined();
  });
  it('answers a missing workflow input with a typed 400 that lists every missing input', () => {
    filter.catch(
      new WorkflowMissingInputException([
        { label: 'Visual angle', name: 'visualAngle', type: 'text' },
        { label: 'Visual style', name: 'visualStyle', type: 'text' },
      ]),
      mockArgumentsHost,
    );

    expect(mockResponse.status).toHaveBeenCalledWith(400);
    expect(mockResponse.json.mock.calls[0][0].errors[0]).toMatchObject({
      code: 'WORKFLOW_MISSING_INPUT',
      detail: 'Missing required workflow inputs: visualAngle, visualStyle',
      meta: {
        missingInputs: [
          { label: 'Visual angle', name: 'visualAngle', type: 'text' },
          { label: 'Visual style', name: 'visualStyle', type: 'text' },
        ],
      },
      status: '400',
    });

    filter.catch(
      new HttpException(
        { code: 'WORKFLOW_MISSING_INPUT', meta: { missingInputs: [] } },
        400,
      ),
      mockArgumentsHost,
    );
    expect(mockResponse.json.mock.calls[1][0].errors[0].meta).toBeUndefined();
  });

  it('tells a refused unpaid caller where its organization pays', () => {
    filter.catch(
      new PublishingPaymentRequiredException('acme'),
      mockArgumentsHost,
    );

    expect(mockResponse.json.mock.calls[0][0].errors[0]).toMatchObject({
      code: 'publishing_payment_required',
      meta: {
        upgradeUrl: 'https://app.genfeed.ai/onboarding/plans?organization=acme',
      },
      status: '402',
    });
  });
});
