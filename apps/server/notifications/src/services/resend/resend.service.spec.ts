import { DEFAULT_PLATFORM_FEATURE_SETTINGS } from '@genfeedai/contracts/constants';
import { LoggerService } from '@libs/logger/logger.service';
import { Test, type TestingModule } from '@nestjs/testing';
import { ConfigService } from '@notifications/config/config.service';
import {
  RESEND_DEFAULT_FROM,
  RESEND_DEVELOPMENT_FROM,
  ResendEmailDeliveryError,
  ResendService,
  resolveResendFromAddress,
  withResendDisplayName,
} from '@notifications/services/resend/resend.service';
import { NotificationRuntimeSettingsService } from '@notifications/services/runtime-settings/notification-runtime-settings.service';
import { Resend } from 'resend';

const mockBatch = vi.fn();
const mockSend = vi.fn();

vi.mock('resend', () => {
  return {
    Resend: vi.fn(function MockResend() {
      return {
        batch: { send: mockBatch },
        emails: { send: mockSend },
      };
    }),
  };
});

describe('ResendService', () => {
  let service: ResendService;
  let configMock: {
    get: ReturnType<typeof vi.fn<(key: string) => string | undefined>>;
    isDevelopment: boolean;
    isResendEnabled: ReturnType<typeof vi.fn>;
  };
  let loggerMock: {
    error: ReturnType<typeof vi.fn>;
    log: ReturnType<typeof vi.fn>;
    warn: ReturnType<typeof vi.fn>;
  };

  beforeEach(async () => {
    configMock = {
      get: vi.fn<(key: string) => string | undefined>(),
      isDevelopment: false,
      isResendEnabled: vi.fn().mockReturnValue(true),
    };

    loggerMock = {
      error: vi.fn(),
      log: vi.fn(),
      warn: vi.fn(),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ResendService,
        { provide: ConfigService, useValue: configMock },
        {
          provide: NotificationRuntimeSettingsService,
          useValue: {
            get: async () => ({
              ...DEFAULT_PLATFORM_FEATURE_SETTINGS,
              emailFromAddress: configMock.get('RESEND_FROM_EMAIL') || null,
              emailReplyToAddress:
                configMock.get('RESEND_REPLY_TO_EMAIL') || null,
            }),
          },
        },
        { provide: LoggerService, useValue: loggerMock },
      ],
    }).compile();

    service = module.get<ResendService>(ResendService);
    mockSend.mockReset();
    mockBatch.mockReset();
    vi.mocked(Resend).mockClear();
  });

  const messages = ['first', 'bad', 'last'].map((name) => ({
    fromName: name,
    headers: { 'List-Unsubscribe': `<https://example.test/${name}>` },
    html: `<p>${name}</p>`,
    replyTo: `${name}@reply.test`,
    subject: 'One\r\nTwo',
    text: name,
    to: `${name}@example.test`,
  }));

  it('maps compact success IDs around a rejected address in one permissive request', async () => {
    mockBatch.mockResolvedValue({
      data: {
        data: [{ id: 'one' }, { id: 'three' }],
        errors: [{ index: 1, message: 'bad@example.test' }],
      },
      error: null,
    });
    expect(
      await service.sendEmailBatch({ idempotencyKey: 'batch-1', messages }),
    ).toEqual({
      results: [
        { emailId: 'one' },
        { message: 'Email provider rejected delivery', retryable: false },
        { emailId: 'three' },
      ],
    });
    expect(mockBatch.mock.calls).toEqual([
      [
        messages.map(({ fromName, ...message }) => ({
          ...message,
          from: `"${fromName}" <no-reply@send.genfeed.ai>`,
          subject: 'One Two',
        })),
        {
          batchValidation: 'permissive',
          idempotencyKey: 'batch-1',
          signal: expect.any(AbortSignal),
        },
      ],
    ]);
  });

  it.each([
    ['rate_limit_exceeded', true],
    ['daily_quota_exceeded', false],
  ])(
    'classifies %s without exposing provider details',
    async (name, retryable) => {
      configMock.get.mockReturnValue('re_secret');
      mockBatch.mockResolvedValue({
        data: null,
        error: {
          name,
          statusCode: 429,
          message: 're_secret first@example.test',
        },
      });
      const result = await service.sendEmailBatch({
        idempotencyKey: 'batch-1',
        messages,
      });
      expect(result.results).toEqual(
        messages.map(() => expect.objectContaining({ retryable })),
      );
      expect(JSON.stringify([result, loggerMock.error.mock.calls])).not.toMatch(
        /re_secret|first@example/,
      );
    },
  );

  it('treats a malformed batch acknowledgement as unconfirmed without logging sensitive details', async () => {
    mockBatch
      .mockResolvedValueOnce({
        data: { data: [{ id: 'one' }], errors: [] },
        error: null,
      })
      .mockRejectedValueOnce(new Error('re_secret first@example.test'));
    for (const idempotencyKey of ['malformed', 'timeout']) {
      await expect(
        service.sendEmailBatch({ idempotencyKey, messages }),
      ).rejects.toMatchObject({
        status: 503,
        message: 'Email batch delivery unconfirmed',
      });
    }
    expect(JSON.stringify(loggerMock.error.mock.calls)).not.toMatch(
      /re_secret|first@example/,
    );
  });

  it('forwards inline JPEG content and its CID without forwarding a remote path', async () => {
    mockSend.mockResolvedValue({ data: { id: 'id' }, error: null });
    const poster = {
      content: 'YWJj',
      contentType: 'image/jpeg' as const,
      contentId: 'film-poster',
      filename: 'poster.jpg',
    };
    await service.sendEmail({
      to: 'test@example.com',
      subject: 'Ready',
      html: '<img src="cid:film-poster">',
      attachments: [Object.assign({ path: 'https://example.invalid' }, poster)],
    });
    expect(mockSend.mock.calls.at(-1)?.[0].attachments).toEqual([poster]);
  });

  it('reports whether Resend is configured', () => {
    configMock.isResendEnabled.mockReturnValue(true);
    expect(service.isConfigured()).toBe(true);

    configMock.isResendEnabled.mockReturnValue(false);
    expect(service.isConfigured()).toBe(false);
  });

  it('skips when Resend is not configured', async () => {
    configMock.isResendEnabled.mockReturnValue(false);

    await expect(
      service.sendEmail({
        html: '<p>hello</p>',
        subject: 'Subject',
        to: 'test@example.com',
      }),
    ).resolves.toBeNull();

    expect(loggerMock.warn).toHaveBeenCalledWith(
      'ResendService sendEmail skipped - Resend not configured',
    );
  });

  it('sends in development when Resend is configured', async () => {
    configMock.isDevelopment = true;
    configMock.get.mockImplementation((key: string) => {
      if (key === 'RESEND_API_KEY') return 're_test';
      if (key === 'RESEND_FROM_EMAIL') return 'Genfeed <no-reply@genfeed.ai>';
      return '';
    });
    mockSend.mockResolvedValue({
      data: { id: 'email_dev' },
      error: null,
    });

    await expect(
      service.sendEmail({
        html: '<p>hello</p>',
        subject: 'Subject',
        to: 'test@example.com',
      }),
    ).resolves.toBe('email_dev');

    expect(mockSend).toHaveBeenCalledWith(
      expect.objectContaining({
        from: RESEND_DEVELOPMENT_FROM,
        subject: 'Subject',
        to: 'test@example.com',
      }),
      { signal: expect.any(AbortSignal) },
    );
    expect(loggerMock.log).not.toHaveBeenCalledWith(
      expect.stringContaining('skipped'),
      expect.anything(),
    );
  });

  it('trims long whitespace runs and keeps spacing inside a subject line', async () => {
    mockSend.mockResolvedValue({ data: { id: 'email' }, error: null });
    await service.sendEmail({
      subject: `One  two${' '.repeat(64000)}\r\n \t\n three${' '.repeat(64000)}`,
      html: '<p>Hello</p>',
      to: 'test@example.com',
    });
    expect(mockSend.mock.calls[0]?.[0].subject).toBe('One  two three');
  });

  it('folds multiline subjects without changing message bodies or idempotency', async () => {
    mockSend.mockResolvedValue({ data: { id: 'email' }, error: null });
    await service.sendEmail({
      subject: 'Launch\r\n  draft\nreview\rnow',
      html: '<p>First\nSecond</p>',
      text: 'First\nSecond',
      to: 'test@example.com',
      idempotencyKey: 'notice-1',
    });
    expect(mockSend).toHaveBeenCalledWith(
      expect.objectContaining({
        subject: 'Launch draft review now',
        html: '<p>First\nSecond</p>',
        text: 'First\nSecond',
      }),
      { idempotencyKey: 'notice-1', signal: expect.any(AbortSignal) },
    );
  });

  it('sends successfully', async () => {
    configMock.get.mockImplementation((key: string) => {
      if (key === 'RESEND_API_KEY') return 're_test';
      if (key === 'RESEND_FROM_EMAIL') return 'Genfeed <no-reply@genfeed.ai>';
      return '';
    });
    mockSend.mockResolvedValue({
      data: { id: 'email_123' },
      error: null,
    });

    await expect(
      service.sendEmail({
        html: '<p>hello</p>',
        idempotencyKey: 'crm/contacted/lead_1',
        subject: 'Subject',
        to: 'test@example.com',
      }),
    ).resolves.toBe('email_123');

    expect(mockSend).toHaveBeenCalledWith(
      expect.objectContaining({
        from: 'Genfeed <no-reply@genfeed.ai>',
        subject: 'Subject',
        to: 'test@example.com',
      }),
      {
        idempotencyKey: 'crm/contacted/lead_1',
        signal: expect.any(AbortSignal),
      },
    );
  });

  it('uses the verified production sender when the platform sender is unset', async () => {
    configMock.get.mockImplementation((key: string) =>
      key === 'RESEND_API_KEY' ? 're_test' : undefined,
    );
    mockSend.mockResolvedValue({ data: { id: 'email_default' }, error: null });

    await expect(
      service.sendEmail({
        html: '<p>hello</p>',
        subject: 'Subject',
        to: 'test@example.com',
      }),
    ).resolves.toBe('email_default');

    expect(mockSend).toHaveBeenCalledWith(
      expect.objectContaining({ from: 'Genfeed <no-reply@send.genfeed.ai>' }),
      { signal: expect.any(AbortSignal) },
    );
  });

  it('surfaces transient Resend failures as retryable delivery errors', async () => {
    mockSend.mockResolvedValue({
      data: null,
      error: {
        message: 'Too many requests',
        name: 'rate_limit_exceeded',
        statusCode: 429,
      },
    });

    const delivery = service.sendEmail({
      html: '<p>hello</p>',
      subject: 'Subject',
      to: 'test@example.com',
    });

    await expect(delivery).rejects.toMatchObject({
      message: 'Too many requests',
      name: ResendEmailDeliveryError.name,
      providerCode: 'rate_limit_exceeded',
      retryable: true,
      statusCode: 429,
    });
    expect(loggerMock.error).toHaveBeenCalledWith(
      'ResendService sendEmail failed',
      expect.objectContaining({ message: 'Email provider request failed' }),
      expect.objectContaining({
        providerCode: 'rate_limit_exceeded',
        providerMessage: 'Too many requests',
        retryable: true,
        statusCode: 429,
      }),
    );
  });

  it('treats SDK-normalized network failures as retryable', async () => {
    mockSend.mockResolvedValue({
      data: null,
      error: {
        message: 'Unable to fetch data',
        name: 'application_error',
        statusCode: null,
      },
    });

    await expect(
      service.sendEmail({
        html: '<p>hello</p>',
        subject: 'Subject',
        to: 'test@example.com',
      }),
    ).rejects.toMatchObject({
      providerCode: 'application_error',
      retryable: true,
      statusCode: null,
    });
  });

  it('retries concurrent requests that reuse an in-flight idempotency key', async () => {
    mockSend.mockResolvedValue({
      data: null,
      error: {
        message: 'The original request is still in progress',
        name: 'concurrent_idempotent_requests',
        statusCode: 409,
      },
    });

    await expect(
      service.sendEmail({
        html: '<p>hello</p>',
        idempotencyKey: 'workflow-status/workflow_1/completed',
        subject: 'Subject',
        to: 'test@example.com',
      }),
    ).rejects.toMatchObject({
      providerCode: 'concurrent_idempotent_requests',
      retryable: true,
      statusCode: 409,
    });
  });

  it('surfaces permanent Resend failures without marking them retryable', async () => {
    mockSend.mockResolvedValue({
      data: null,
      error: {
        message: 'Invalid recipient',
        name: 'validation_error',
        statusCode: 422,
      },
    });

    await expect(
      service.sendEmail({
        html: '<p>hello</p>',
        subject: 'Subject',
        to: 'invalid',
      }),
    ).rejects.toMatchObject({
      message: 'Invalid recipient',
      providerCode: 'validation_error',
      retryable: false,
      statusCode: 422,
    });
  });

  it('logs Resend domain validation details without recipient addresses or API keys', async () => {
    configMock.get.mockImplementation((key: string) =>
      key === 'RESEND_API_KEY' ? 're_test' : undefined,
    );
    mockSend.mockResolvedValue({
      data: null,
      error: {
        message:
          'The genfeed.ai domain is not verified. Recipient: test@example.com. API key: re_test',
        name: 'validation_error',
        statusCode: 403,
      },
    });

    await expect(
      service.sendEmail({
        html: '<p>hello</p>',
        subject: 'Subject',
        to: 'test@example.com',
      }),
    ).rejects.toMatchObject({
      providerCode: 'validation_error',
      retryable: false,
      statusCode: 403,
    });

    expect(loggerMock.error).toHaveBeenCalledTimes(1);
    expect(loggerMock.error).toHaveBeenCalledWith(
      'ResendService sendEmail failed',
      expect.objectContaining({ message: 'Email provider request failed' }),
      {
        provider: 'resend',
        providerCode: 'validation_error',
        providerMessage:
          'The genfeed.ai domain is not verified. Recipient: [REDACTED]. API key: [REDACTED]',
        retryable: false,
        statusCode: 403,
      },
    );
  });

  it('does not retry quota failures that cannot recover within the retry window', async () => {
    mockSend.mockResolvedValue({
      data: null,
      error: {
        message: 'Monthly quota exceeded',
        name: 'monthly_quota_exceeded',
        statusCode: 429,
      },
    });

    await expect(
      service.sendEmail({
        html: '<p>hello</p>',
        subject: 'Subject',
        to: 'test@example.com',
      }),
    ).rejects.toMatchObject({
      providerCode: 'monthly_quota_exceeded',
      retryable: false,
      statusCode: 429,
    });
  });

  it('surfaces thrown transport failures as retryable delivery errors', async () => {
    mockSend.mockRejectedValue(new Error('socket closed'));

    await expect(
      service.sendEmail({
        html: '<p>hello</p>',
        subject: 'Subject',
        to: 'test@example.com',
      }),
    ).rejects.toMatchObject({
      message: 'socket closed',
      providerCode: null,
      retryable: true,
      statusCode: null,
    });
  });
});

describe('resolveResendFromAddress', () => {
  it('uses Resend onboarding sender in development so unverified product domains still deliver', () => {
    expect(
      resolveResendFromAddress({
        configuredFrom: 'Genfeed <no-reply@genfeed.ai>',
        isDevelopment: true,
      }),
    ).toBe(RESEND_DEVELOPMENT_FROM);
  });

  it('keeps an explicit resend.dev sender in development', () => {
    expect(
      resolveResendFromAddress({
        configuredFrom: 'QA <qa@resend.dev>',
        isDevelopment: true,
      }),
    ).toBe('QA <qa@resend.dev>');
  });

  it('uses the configured production sender outside development', () => {
    expect(
      resolveResendFromAddress({
        configuredFrom: 'Genfeed <updates@genfeed.ai>',
        isDevelopment: false,
      }),
    ).toBe('Genfeed <updates@genfeed.ai>');
  });

  it('falls back to the verified product sender when production from is unset', () => {
    expect(RESEND_DEFAULT_FROM).toBe('Genfeed <no-reply@send.genfeed.ai>');
    expect(
      resolveResendFromAddress({
        configuredFrom: undefined,
        isDevelopment: false,
      }),
    ).toBe(RESEND_DEFAULT_FROM);
  });
});

describe('withResendDisplayName', () => {
  it.each([
    [
      'Genfeed <no-reply@send.genfeed.ai>',
      'Field Notes',
      '"Field Notes" <no-reply@send.genfeed.ai>',
    ],
    [
      'no-reply@send.genfeed.ai',
      'Field Notes',
      '"Field Notes" <no-reply@send.genfeed.ai>',
    ],
    [
      'Genfeed <no-reply@send.genfeed.ai>',
      'Evil"\r\nBcc: <x@y.z>',
      '"EvilBcc: x@y.z" <no-reply@send.genfeed.ai>',
    ],
    [
      'Genfeed <no-reply@send.genfeed.ai>',
      '   ',
      'Genfeed <no-reply@send.genfeed.ai>',
    ],
    [
      'Genfeed <no-reply@send.genfeed.ai>',
      undefined,
      'Genfeed <no-reply@send.genfeed.ai>',
    ],
  ])(
    'keeps the verified address of %s for display name %j',
    (from, name, expected) => {
      expect(withResendDisplayName(from, name)).toBe(expected);
    },
  );
});
