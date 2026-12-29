import { MCP_ACTION_ORIGIN_PROOF_HEADER } from '@genfeedai/contracts';
import {
  UNATTRIBUTED_FORWARDED_HEADER,
  UNATTRIBUTED_FORWARDED_VALUE,
} from '@genfeedai/contracts/constants';
import { LoggerService } from '@libs/logger/logger.service';
import { ConfigService } from '@mcp/config/config.service';
import { AuthResult, AuthService } from '@mcp/services/auth.service';
import { HttpService } from '@nestjs/axios';
import { Test, TestingModule } from '@nestjs/testing';
import { of, throwError } from 'rxjs';

const WHOAMI_URL = 'https://api.genfeed.ai/v1/auth/whoami';

function whoamiResponse(data: Record<string, unknown>, status = 200) {
  return of({ data: { data }, status });
}

describe('AuthService (MCP)', () => {
  let service: AuthService;

  // GENFEEDAI_API_URL is configured WITHOUT /v1; the service normalizes it.
  const mockConfigService = {
    get: vi.fn((key: string) =>
      key === 'GENFEEDAI_API_KEY'
        ? 'internal-service-key'
        : 'https://api.genfeed.ai',
    ),
  };

  const mockHttpService = {
    get: vi.fn(),
    post: vi.fn(),
  };

  const mockLoggerService = {
    debug: vi.fn(),
    error: vi.fn(),
    log: vi.fn(),
    warn: vi.fn(),
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AuthService,
        { provide: HttpService, useValue: mockHttpService },
        { provide: ConfigService, useValue: mockConfigService },
        { provide: LoggerService, useValue: mockLoggerService },
      ],
    }).compile();

    service = module.get<AuthService>(AuthService);
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it('refreshes only subscribed credentials and closes revoked streams', async () => {
    vi.useFakeTimers();
    const initial: AuthResult = {
      valid: true,
      role: 'user',
      userId: 'member',
      organizationId: 'org',
      permissions: { scopes: ['posts:draft'] },
    };
    const changed = vi.fn();
    const revoked = vi.fn();
    const read = vi
      .spyOn(service, 'authenticateRequest')
      .mockResolvedValueOnce(initial)
      .mockResolvedValueOnce({ ...initial, permissions: { scopes: [] } })
      .mockResolvedValueOnce({ ...initial, role: 'admin' })
      .mockResolvedValueOnce({
        ...initial,
        permissions: { unavailableModules: ['ads'] },
      })
      .mockResolvedValue({ valid: false });
    const stop = service.watchPermissions('fixture', initial, changed, revoked);
    try {
      await vi.advanceTimersByTimeAsync(60000);
      expect(changed).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(180000);
      expect(changed).toHaveBeenCalledTimes(3);
      await vi.advanceTimersByTimeAsync(60000);
      expect(revoked).toHaveBeenCalled();
      stop();
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      stop();
      read.mockRestore();
      vi.useRealTimers();
    }
  });
  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('authenticateRequest', () => {
    const apiKey = `gf_${'a'.repeat(30)}`;
    const jwtToken = `eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.${'a'.repeat(30)}`;

    it.each(['claude', 'unexpected-mode'])(
      'carries restricted whoami policy %s and fails closed',
      async (mcpAccessMode) => {
        mockHttpService.get.mockReturnValue(
          whoamiResponse({
            isApiKey: true,
            organization: { id: 'org-123' },
            user: { id: 'user-456' },
            mcpAccessMode,
          }),
        );
        expect(await service.authenticateRequest(apiKey)).toMatchObject({
          valid: true,
          accessMode: 'claude',
        });
      },
    );

    it('should return invalid for short token', async () => {
      const result: AuthResult = await service.authenticateRequest('short');
      expect(result.valid).toBe(false);
      expect(result.error).toBe('Invalid token format');
    });

    it('should return invalid for empty token', async () => {
      const result: AuthResult = await service.authenticateRequest('');
      expect(result.valid).toBe(false);
      expect(result.error).toBe('Invalid token format');
    });

    it('resolves identity for an API key via the /v1 whoami endpoint', async () => {
      mockHttpService.get.mockReturnValue(
        whoamiResponse({
          isApiKey: true,
          organization: { id: 'org-123' },
          role: 'admin',
          scopes: ['videos:read'],
          user: { id: 'user-456' },
        }),
      );

      const result: AuthResult = await service.authenticateRequest(apiKey);

      expect(mockHttpService.get).toHaveBeenCalledWith(WHOAMI_URL, {
        headers: {
          Authorization: `Bearer ${apiKey}`,
          [UNATTRIBUTED_FORWARDED_HEADER]: UNATTRIBUTED_FORWARDED_VALUE,
          [MCP_ACTION_ORIGIN_PROOF_HEADER]:
            'Qr4bP6k-qVZGg3vfc9dLxHTynsF-ZfeCH_0bjXWLlaA',
        },
        timeout: 5000,
      });
      expect(result).toMatchObject({
        isApiKey: true,
        organizationId: 'org-123',
        role: 'user',
        userId: 'user-456',
        valid: true,
      });
    });

    it('does not treat an owner-issued API key as MCP admin without an admin scope', async () => {
      mockHttpService.get.mockReturnValue(
        whoamiResponse({
          isApiKey: true,
          organization: { id: 'org-123' },
          role: 'owner',
          scopes: ['videos:read', 'posts:draft'],
          user: { id: 'user-456' },
        }),
      );

      const result = await service.authenticateRequest(apiKey);
      expect(result.role).toBe('user');
    });

    it('grants the MCP admin tier only when the API key has an explicit admin scope', async () => {
      mockHttpService.get.mockReturnValue(
        whoamiResponse({
          isApiKey: true,
          organization: { id: 'org-123' },
          role: 'owner',
          scopes: ['admin'],
          user: { id: 'user-456' },
        }),
      );

      const result = await service.authenticateRequest(apiKey);
      expect(result.role).toBe('admin');
    });

    it('does not cache gf_ API keys so revocation takes effect immediately', async () => {
      mockHttpService.get
        .mockReturnValueOnce(
          whoamiResponse({
            isApiKey: true,
            organization: { id: 'org-123' },
            role: 'user',
            user: { id: 'user-456' },
          }),
        )
        .mockReturnValueOnce(throwError(() => ({ response: { status: 401 } })));

      const first = await service.authenticateRequest(apiKey);
      expect(first.valid).toBe(true);

      const second = await service.authenticateRequest(apiKey);
      expect(second.valid).toBe(false);
      expect(mockHttpService.get).toHaveBeenCalledTimes(2);
    });

    it('caches successful Better Auth session resolutions', async () => {
      mockHttpService.get.mockReturnValue(
        whoamiResponse({
          isApiKey: false,
          organization: { id: 'org-789' },
          role: 'creator',
          user: { id: 'user-123' },
        }),
      );

      await service.authenticateRequest(jwtToken);
      await service.authenticateRequest(jwtToken);
      expect(mockHttpService.get).toHaveBeenCalledTimes(1);
    });

    it('resolves identity for a Better Auth JWT via the same whoami endpoint', async () => {
      mockHttpService.get.mockReturnValue(
        whoamiResponse({
          isApiKey: false,
          organization: { id: 'org-789' },
          role: 'owner',
          user: { id: 'user-123' },
        }),
      );

      const result: AuthResult = await service.authenticateRequest(jwtToken);

      expect(mockHttpService.get).toHaveBeenCalledWith(WHOAMI_URL, {
        headers: {
          Authorization: `Bearer ${jwtToken}`,
          [UNATTRIBUTED_FORWARDED_HEADER]: UNATTRIBUTED_FORWARDED_VALUE,
          [MCP_ACTION_ORIGIN_PROOF_HEADER]:
            'Qr4bP6k-qVZGg3vfc9dLxHTynsF-ZfeCH_0bjXWLlaA',
        },
        timeout: 5000,
      });
      // `owner` is the highest org role → maps to the admin MCP tier.
      expect(result).toMatchObject({
        organizationId: 'org-789',
        role: 'admin',
        userId: 'user-123',
        valid: true,
      });
    });

    it('maps non-privileged and missing roles to the user tier', async () => {
      mockHttpService.get.mockReturnValueOnce(
        whoamiResponse({
          organization: { id: 'o' },
          role: 'creator',
          user: { id: 'u' },
        }),
      );
      const creator = await service.authenticateRequest(apiKey);
      expect(creator.role).toBe('user');

      mockHttpService.get.mockReturnValueOnce(
        whoamiResponse({ organization: { id: 'o' }, user: { id: 'u' } }),
      );
      const noRole = await service.authenticateRequest(apiKey);
      expect(noRole.role).toBe('user');
    });

    it('maps an unrecognized future role to the user tier (deny-by-default)', async () => {
      // A role string the MCP server does not know about (e.g. a new 'billing'
      // org role added later) must NOT silently elevate — it falls through to
      // the user tier so admin-gated tools stay denied until the mapping is
      // updated deliberately.
      mockHttpService.get.mockReturnValue(
        whoamiResponse({
          organization: { id: 'o' },
          role: 'billing',
          user: { id: 'u' },
        }),
      );

      const result = await service.authenticateRequest(apiKey);
      expect(result.role).toBe('user');
    });

    it('preserves the superadmin tier for session tokens', async () => {
      mockHttpService.get.mockReturnValue(
        whoamiResponse({
          isApiKey: false,
          organization: { id: 'o' },
          role: 'superadmin',
          user: { id: 'u' },
        }),
      );

      const result = await service.authenticateRequest(jwtToken);
      expect(result.role).toBe('superadmin');
    });

    it('does not let a gf_ key inherit superadmin from the issuer', async () => {
      mockHttpService.get.mockReturnValue(
        whoamiResponse({
          isApiKey: true,
          organization: { id: 'o' },
          role: 'superadmin',
          scopes: ['videos:read'],
          user: { id: 'u' },
        }),
      );

      const result = await service.authenticateRequest(apiKey);
      expect(result.role).toBe('user');
    });

    it('keeps an empty-role (no membership) caller authenticated at the user tier', async () => {
      // Empty role legitimately occurs (self-hosted single-tenant has no
      // memberships; a removed member). We keep the caller authenticated but
      // deny-by-default for admin tools by mapping to the user tier. The API
      // re-enforces membership on the actual tool calls.
      mockHttpService.get.mockReturnValue(
        whoamiResponse({
          organization: { id: 'o' },
          role: '',
          user: { id: 'u' },
        }),
      );

      const result = await service.authenticateRequest(apiKey);
      expect(result.valid).toBe(true);
      expect(result.role).toBe('user');
    });

    it('returns invalid when whoami responds with a non-200 status', async () => {
      mockHttpService.get.mockReturnValue(whoamiResponse({}, 204));

      const result = await service.authenticateRequest(jwtToken);
      expect(result.valid).toBe(false);
      expect(result.error).toBe('Invalid token');
    });

    it('returns a transient error on network failure', async () => {
      mockHttpService.get.mockReturnValue(
        throwError(() => new Error('Network error')),
      );

      const result = await service.authenticateRequest(jwtToken);
      expect(result.valid).toBe(false);
      expect(result.error).toBe('Auth service temporarily unavailable');
      expect(result.isUnavailable).toBe(true);
    });

    it('logs a warning instead of an error when the whoami check times out', async () => {
      mockHttpService.get.mockReturnValue(
        throwError(() =>
          Object.assign(new Error('timeout of 5000ms exceeded'), {
            code: 'ECONNABORTED',
          }),
        ),
      );

      const result = await service.authenticateRequest(jwtToken);
      expect(result).toMatchObject({
        error: 'Auth service temporarily unavailable',
        isUnavailable: true,
        retryAfterSeconds: 5,
        valid: false,
      });
      expect(mockLoggerService.warn).toHaveBeenCalledWith(
        'Authentication check timed out',
        expect.not.objectContaining({ message: expect.anything() }),
      );
      expect(mockLoggerService.error).not.toHaveBeenCalled();
    });

    it('treats an upstream 5xx as unavailable, not as a bad token', async () => {
      mockHttpService.get.mockReturnValue(
        throwError(() => ({ response: { status: 503 } })),
      );

      const result = await service.authenticateRequest(jwtToken);
      expect(result.valid).toBe(false);
      expect(result.isUnavailable).toBe(true);
    });

    it('reports a whoami 429 as rate limited, not as an outage, and passes Retry-After through', async () => {
      mockHttpService.get.mockReturnValue(
        throwError(() => ({
          response: { headers: { 'retry-after': '42' }, status: 429 },
        })),
      );

      const result = await service.authenticateRequest(jwtToken);
      expect(result.valid).toBe(false);
      expect(result.isRateLimited).toBe(true);
      expect(result.isUnavailable).toBeUndefined();
      expect(result.error).toContain('429');
      expect(result.retryAfterSeconds).toBe(42);
    });

    it('honors whoami Retry-After per credential, then checks revocation again', async () => {
      vi.useFakeTimers();
      try {
        mockHttpService.get
          .mockReturnValueOnce(
            throwError(() => ({
              response: { headers: { 'retry-after': '42' }, status: 429 },
            })),
          )
          .mockReturnValue(throwError(() => ({ response: { status: 401 } })));
        expect(
          (await service.authenticateRequest(apiKey)).retryAfterSeconds,
        ).toBe(42);
        vi.advanceTimersByTime(1500);
        expect(
          (await service.authenticateRequest(apiKey)).retryAfterSeconds,
        ).toBe(41);
        expect((await service.authenticateRequest(jwtToken)).error).toBe(
          'Invalid bearer token',
        );
        vi.advanceTimersByTime(40500);
        expect((await service.authenticateRequest(apiKey)).error).toBe(
          'Invalid bearer token',
        );
      } finally {
        vi.useRealTimers();
      }
    });

    it('returns invalid on a 401 from whoami', async () => {
      mockHttpService.get.mockReturnValue(
        throwError(() => ({ response: { status: 401 } })),
      );

      const result = await service.authenticateRequest(jwtToken);
      expect(result.valid).toBe(false);
      expect(result.error).toBe('Invalid bearer token');
    });
  });

  describe('extractBearerToken', () => {
    it('should extract token from valid Bearer header', () => {
      const token = service.extractBearerToken('Bearer my-token-123');
      expect(token).toBe('my-token-123');
    });

    it('should return null for missing header', () => {
      const token = service.extractBearerToken(undefined);
      expect(token).toBeNull();
    });

    it('should return null for non-Bearer header', () => {
      const token = service.extractBearerToken('Basic abc123');
      expect(token).toBeNull();
    });

    it('should return null for empty header', () => {
      const token = service.extractBearerToken('');
      expect(token).toBeNull();
    });

    it('should return null for a header with surplus fields', () => {
      // Regression coverage for #5206: a naive `startsWith`/`substring(7)`
      // parse keeps everything after "Bearer ", including surplus fields,
      // as one opaque token instead of rejecting the malformed shape.
      const token = service.extractBearerToken('Bearer my-token-123 extra');
      expect(token).toBeNull();
    });

    it('should return null for a single-field header', () => {
      const token = service.extractBearerToken('Bearer');
      expect(token).toBeNull();
    });

    it.each([
      ['bearer', 'bearer my-token-123'],
      ['BEARER', 'BEARER my-token-123'],
      ['BeArEr', 'BeArEr my-token-123'],
    ])(
      // RFC 7235: scheme names are case-insensitive.
      'should extract the token from a %s scheme',
      (_label, authHeader) => {
        const token = service.extractBearerToken(authHeader);
        expect(token).toBe('my-token-123');
      },
    );
  });
});
