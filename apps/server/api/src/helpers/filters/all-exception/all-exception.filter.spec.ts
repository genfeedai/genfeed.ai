import { BrandedGenerationBlockedException } from '@api/helpers/exceptions/branded-generation-blocked/branded-generation-blocked.exception';
import { PersistedVideoGenerationException } from '@api/helpers/exceptions/persisted-video-generation/persisted-video-generation.exception';
import { createMockExecutionContext } from '@api-test/mocks/controller.mocks';
import { runWithWideEvent } from '@libs/logger/wide-event/wide-event.context';
import { startWideEvent } from '@libs/logger/wide-event/wide-event.lifecycle';
import { type ArgumentsHost, HttpStatus } from '@nestjs/common';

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
  catch(exception: unknown, host: ArgumentsHost): void;
};
/** Runs a filter inside a request's wide event and returns the event. */
function catchWithWideEvent(
  filter: FilterInstance,
  exception: unknown,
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

describe('AllExceptionFilter', () => {
  let AllExceptionFilterClass: FilterConstructor;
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
      '@api/helpers/filters/all-exception/all-exception.filter'
    );
    AllExceptionFilterClass =
      module.AllExceptionFilter as unknown as FilterConstructor;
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

    filter = new AllExceptionFilterClass(mockLoggerService, mockConfigService);
  });

  it('redacts a key in the request address it answers with', () => {
    const host = createMockExecutionContext({
      request: {
        ...mockRequest,
        originalUrl: '/v1/public/events/orders/kQzNwXyRtPbLmVcD',
      },
      response: mockResponse,
    });

    filter.catch(new Error('Test error'), host);

    expect(mockResponse.json.mock.calls[0][0].errors[0].source).toEqual({
      pointer: '/v1/public/events/orders/[REDACTED]',
    });
  });

  it('should handle generic exceptions', () => {
    const exception = new Error('Test error');

    const event = catchWithWideEvent(filter, exception, mockArgumentsHost);

    // The real error is recorded regardless of environment
    expect(event.error).toMatchObject({
      message: 'Test error',
      status: HttpStatus.INTERNAL_SERVER_ERROR,
      type: 'Error',
    });
    expect(mockResponse.status).toHaveBeenCalledWith(
      HttpStatus.INTERNAL_SERVER_ERROR,
    );
    // JSONAPIError wraps errors in an { errors: [...] } structure with code as string
    expect(mockResponse.json).toHaveBeenCalledWith(
      expect.objectContaining({
        errors: expect.arrayContaining([
          expect.objectContaining({
            code: String(HttpStatus.INTERNAL_SERVER_ERROR),
            detail: 'Test error',
            source: expect.any(Object),
            title: expect.any(String),
          }),
        ]),
      }),
    );
  });

  it('should capture exception to Sentry', () => {
    const exception = new Error('Test error');

    filter.catch(exception, mockArgumentsHost);

    expect(Sentry.captureException).toHaveBeenCalledWith(exception);
  });

  it('groups an empty provider account into one issue across routes', () => {
    const exception = PersistedVideoGenerationException.from(
      Object.assign(new Error('no credit'), {
        providerBalance: { failure: 'insufficient-credit', provider: 'fal' },
      }),
      ['video-1'],
    );

    filter.catch(exception, mockArgumentsHost);

    expect(Sentry.captureException).toHaveBeenCalledWith(
      exception,
      expect.objectContaining({ fingerprint: ['provider-balance', 'fal'] }),
    );
  });

  it('should not capture exceptions that resolve to a 4xx status', () => {
    const exception = {
      getResponse: () => ({ message: 'Cannot POST /' }),
      getStatus: () => HttpStatus.NOT_FOUND,
      name: 'NotFoundException',
    };

    filter.catch(exception, mockArgumentsHost);

    expect(Sentry.captureException).not.toHaveBeenCalled();
    expect(mockResponse.status).toHaveBeenCalledWith(HttpStatus.NOT_FOUND);
  });

  it('should log exception in development mode', () => {
    // Change to development mode
    mockConfigService.get.mockImplementation((key: string) => {
      if (key === 'GENFEEDAI_API_URL') {
        return 'http://api.example.com';
      }
      if (key === 'SENTRY_ENVIRONMENT') {
        return 'development';
      }
      if (key === 'SENTRY_DSN') {
        return 'https://test@sentry.io/123';
      }
      return null;
    });

    const devFilter = new AllExceptionFilterClass(
      mockLoggerService,
      mockConfigService,
    );
    const exception = new Error('Test error');

    const event = catchWithWideEvent(devFilter, exception, mockArgumentsHost);

    expect(event.error).toMatchObject({ message: 'Test error', status: 500 });
    expect(Sentry.captureException).not.toHaveBeenCalled();
  });

  it('only the typed persisted wrapper exposes bounded identity with redacted generic detail', () => {
    filter.catch(
      PersistedVideoGenerationException.from(
        new Error('private provider detail'),
        ['saved'],
      ),
      mockArgumentsHost,
    );
    expect(mockResponse.json.mock.calls[0][0].errors[0]).toMatchObject({
      status: '500',
      detail: 'An unexpected error occurred',
      meta: { persistedVideoIngredientIds: ['saved'] },
    });
    filter.catch(
      {
        getStatus: () => 422,
        getResponse: () => ({
          detail: 'Review',
          meta: { persistedVideoIngredientIds: ['forged'] },
        }),
      },
      mockArgumentsHost,
    );
    expect(mockResponse.json.mock.calls[1][0].errors[0].meta).toBeUndefined();
  });
  it('exposes the branded receipt id only for the typed blocked exception', () => {
    filter.catch(
      new BrandedGenerationBlockedException(409, 'no_approved_revision', 'r-1'),
      mockArgumentsHost,
    );
    expect(mockResponse.json.mock.calls[0][0].errors[0]).toMatchObject({
      status: '409',
      meta: { brandedGenerationReceiptId: 'r-1' },
    });
    filter.catch(
      {
        getStatus: () => 409,
        getResponse: () => ({
          detail: 'Review',
          meta: { brandedGenerationReceiptId: 'forged' },
        }),
      },
      mockArgumentsHost,
    );
    expect(mockResponse.json.mock.calls[1][0].errors[0].meta).toBeUndefined();
  });
});

describe('AllExceptionFilter on a hosted deployment outside production', () => {
  const respond = async (env: Record<string, string>) => {
    const { AllExceptionFilter } = await import(
      '@api/helpers/filters/all-exception/all-exception.filter'
    );
    const json = vi.fn();
    const res = { json, status: vi.fn().mockReturnValue({ json }) };
    const filter = new AllExceptionFilter(
      { error: vi.fn(), log: vi.fn(), warn: vi.fn() } as never,
      { get: (key: string) => env[key] ?? null } as never,
    );
    filter.catch(new RangeError('Maximum call stack size exceeded'), {
      switchToHttp: () => ({
        getRequest: () => ({ originalUrl: '/v1/tags', path: '/v1/tags' }),
        getResponse: () => res,
      }),
    } as never);
    return JSON.stringify(json.mock.calls[0]?.[0]);
  };

  it('keeps raw error text out of the response when GENFEED_CLOUD is set', async () => {
    const body = await respond({
      GENFEED_CLOUD: 'true',
      NODE_ENV: 'development',
    });

    expect(body).not.toContain('Maximum call stack size exceeded');
    expect(body).toContain('An unexpected error occurred');
  });

  it('still shows raw error text on a self-hosted development install', async () => {
    const body = await respond({ NODE_ENV: 'development' });

    expect(body).toContain('Maximum call stack size exceeded');
  });
});
