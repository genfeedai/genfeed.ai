import { AuthWhoamiController } from '@api/auth/controllers/auth-whoami.controller';
import { AgentLocalTurnsController } from '@api/collections/agent-threads/controllers/agent-local-turns.controller';
import type { ApiKeyDocument } from '@api/collections/api-keys/schemas/api-key.schema';
import { ApiKeysService } from '@api/collections/api-keys/services/api-keys.service';
import { ApiKeyAuthGuard } from '@api/helpers/guards/api-key/api-key.guard';
import { createMockExecutionContext } from '@api-test/mocks/controller.mocks';
import { mockRequest as buildMockRequest } from '@api-test/mocks/service.mocks';
import {
  ActionOrigin,
  ApiKeyCategory,
  MCP_ACTION_ORIGIN_PROOF_HEADER,
} from '@genfeedai/contracts';
import { testId } from '@helpers/testing/test-id.helper';
import {
  type ExecutionContext,
  HttpStatus,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Test, type TestingModule } from '@nestjs/testing';

describe('ApiKeyAuthGuard', () => {
  let guard: ApiKeyAuthGuard;
  let apiKeysService: ApiKeysService;
  let reflector: Reflector;
  let request: ReturnType<typeof buildMockRequest>;
  let mockContext: ExecutionContext;

  const mockApiKeyId = testId('apikey');
  const mockApiKeyOrgId = testId('org');
  const mockApiKeyUserId = testId('user');
  const mockFallbackBrandId = testId('brand');

  const mockApiKey: ApiKeyDocument = {
    allowedIps: ['192.168.1.1'],
    category: ApiKeyCategory.GENFEEDAI,
    createdAt: new Date(),
    // #5219: optional MCP default-brand pointer, unset by default here.
    defaultBrandId: null,
    description: null,
    expiresAt: null,
    id: mockApiKeyId,
    isRevoked: false,
    key: 'hashed_key_value',
    keyFingerprint: null,
    keyLastFour: null,
    label: 'Test API Key',
    lastUsedAt: null,
    lastUsedIp: null,
    metadata: null,
    organizationId: mockApiKeyOrgId,
    rateLimit: 60,
    revokedAt: null,
    scopes: ['videos:create', 'videos:read'],
    updatedAt: new Date(),
    usageCount: 0,
    userId: mockApiKeyUserId,
  };

  beforeEach(async () => {
    request = buildMockRequest({
      connection: { remoteAddress: '192.168.1.1' },
      headers: { authorization: 'Bearer gf_test_abc123' },
      ip: '192.168.1.1',
      user: null,
    });
    mockContext = createMockExecutionContext({ request });

    const mockApiKeysService = {
      canSwitchOrganizations: vi.fn().mockReturnValue(false),
      checkRateLimit: vi.fn(),
      findByKey: vi.fn(),
      hasScope: vi.fn(),
      hasTrustedMcpOriginProof: vi.fn().mockReturnValue(true),
      isActiveMember: vi.fn().mockResolvedValue(true),
      isIpAllowed: vi.fn(),
      isMcpOAuthSession: vi.fn().mockReturnValue(false),
      readMcpAccessMode: vi.fn().mockReturnValue('standard'),
      resolveActionOrigin: vi.fn().mockReturnValue(ActionOrigin.API),
      // #5219: request-scoped brandId resolution — no key default brand by
      // default, falling back to some brand in the org (never the org id).
      resolveAnyBrandId: vi.fn().mockResolvedValue(mockFallbackBrandId),
      resolveEffectiveOrganizationId: vi
        .fn()
        .mockImplementation(async (key: { organizationId: string }) =>
          String(key.organizationId),
        ),
      resolveValidDefaultBrandId: vi.fn().mockResolvedValue(undefined),
      updateLastUsed: vi.fn(),
    };

    const mockReflector = {
      get: vi.fn(),
      getAllAndOverride: vi.fn(),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ApiKeyAuthGuard,
        {
          provide: ApiKeysService,
          useValue: mockApiKeysService,
        },
        {
          provide: Reflector,
          useValue: mockReflector,
        },
      ],
    }).compile();

    guard = module.get<ApiKeyAuthGuard>(ApiKeyAuthGuard);
    apiKeysService = module.get<ApiKeysService>(ApiKeysService);
    reflector = module.get<Reflector>(Reflector);
  });

  it('should be defined', () => {
    expect(guard).toBeDefined();
  });

  describe('canActivate', () => {
    it.each([
      [true, true, true],
      [true, false, false],
      [false, true, false],
    ])(
      'selects a dedicated budget only for signed identity requests (identity %s, trusted %s)',
      async (identity, trusted, allowed) => {
        mockContext = createMockExecutionContext({
          request: {
            ...request,
            headers: {
              ...request.headers,
              [MCP_ACTION_ORIGIN_PROOF_HEADER]: 'test-proof',
            },
          },
          response: { setHeader: vi.fn() },
        });
        guard = new ApiKeyAuthGuard(apiKeysService, new Reflector());
        vi.mocked(mockContext.getClass).mockReturnValue(AuthWhoamiController);
        vi.mocked(mockContext.getHandler).mockReturnValue(
          identity ? AuthWhoamiController.prototype.whoami : () => undefined,
        );
        vi.spyOn(apiKeysService, 'findByKey').mockResolvedValue(mockApiKey);
        vi.spyOn(apiKeysService, 'isIpAllowed').mockReturnValue(true);
        vi.spyOn(apiKeysService, 'hasTrustedMcpOriginProof').mockReturnValue(
          trusted,
        );
        vi.spyOn(apiKeysService, 'checkRateLimit').mockImplementation(
          async (_key, budget) => ({
            allowed: budget === 'mcp-identity',
            limit: 60,
            retryAfterSeconds: 5,
          }),
        );
        if (allowed)
          await expect(guard.canActivate(mockContext)).resolves.toBe(true);
        else
          await expect(guard.canActivate(mockContext)).rejects.toMatchObject({
            status: 429,
          });
      },
    );

    it.each([
      ['recordLive', 'local-turn'],
      ['renew', 'local-turn'],
      ['start', undefined],
      ['stop', undefined],
    ] as const)(
      'keeps what a running local turn sends by itself off the key limit (%s)',
      async (handler, budget) => {
        guard = new ApiKeyAuthGuard(apiKeysService, new Reflector());
        vi.mocked(mockContext.getHandler).mockReturnValue(
          AgentLocalTurnsController.prototype[handler],
        );
        vi.mocked(mockContext.getClass).mockReturnValue(
          AgentLocalTurnsController,
        );
        vi.spyOn(apiKeysService, 'findByKey').mockResolvedValue(mockApiKey);
        vi.spyOn(apiKeysService, 'isIpAllowed').mockReturnValue(true);
        const checkRateLimit = vi
          .spyOn(apiKeysService, 'checkRateLimit')
          .mockRejectedValue(new Error('checked'));

        await expect(guard.canActivate(mockContext)).rejects.toThrow('checked');
        expect(checkRateLimit.mock.lastCall?.[1]).toBe(budget);
      },
    );

    it('should throw UnauthorizedException when no authorization header', async () => {
      request = buildMockRequest({ ...request, headers: {} });
      mockContext = createMockExecutionContext({ request });

      await expect(guard.canActivate(mockContext)).rejects.toThrow(
        new UnauthorizedException('API key required'),
      );
    });

    it('should throw UnauthorizedException for invalid authorization format', async () => {
      request = buildMockRequest({
        ...request,
        headers: { authorization: 'InvalidFormat' },
      });
      mockContext = createMockExecutionContext({ request });

      await expect(guard.canActivate(mockContext)).rejects.toThrow(
        new UnauthorizedException('Invalid authorization format'),
      );
    });

    it.each([
      ['Bearer', 'Bearer gf_test_abc123 extra'],
      ['ApiKey', 'ApiKey gf_test_abc123 extra'],
    ])(
      'should throw UnauthorizedException for a %s header with surplus fields',
      async (_scheme, authorization) => {
        request = buildMockRequest({
          ...request,
          headers: { authorization },
        });
        mockContext = createMockExecutionContext({ request });

        await expect(guard.canActivate(mockContext)).rejects.toThrow(
          new UnauthorizedException('Invalid authorization format'),
        );
        expect(apiKeysService.findByKey).not.toHaveBeenCalled();
      },
    );

    it.each([
      ['bearer', 'bearer gf_test_abc123'],
      ['BEARER', 'BEARER gf_test_abc123'],
      ['apikey', 'apikey gf_test_abc123'],
      ['ApiKEY', 'ApiKEY gf_test_abc123'],
    ])(
      // Regression coverage for #5206 follow-up: RFC 7235 scheme names are
      // case-insensitive. CombinedAuthGuard already recognizes a
      // case-varied `bearer` scheme and routes `gf_` tokens here — this
      // guard's own comparison must accept the same casing instead of
      // 401ing a request CombinedAuthGuard already decided was a bearer
      // token.
      'accepts a %s scheme (case-insensitive per RFC 7235)',
      async (_label, authorization) => {
        request = buildMockRequest({
          ...request,
          headers: { authorization },
        });
        mockContext = createMockExecutionContext({ request });
        vi.spyOn(apiKeysService, 'findByKey').mockResolvedValue(mockApiKey);
        vi.spyOn(apiKeysService, 'isIpAllowed').mockReturnValue(true);
        vi.spyOn(apiKeysService, 'checkRateLimit').mockResolvedValue({
          allowed: true,
          limit: 60,
          retryAfterSeconds: 0,
        });

        const result = await guard.canActivate(mockContext);

        expect(result).toBe(true);
        expect(apiKeysService.findByKey).toHaveBeenCalledWith('gf_test_abc123');
      },
    );

    it('should return true for non-API key tokens', async () => {
      request = buildMockRequest({
        ...request,
        headers: { authorization: 'Bearer jwt_token_123' },
      });
      mockContext = createMockExecutionContext({ request });

      const result = await guard.canActivate(mockContext);

      expect(result).toBe(true);
      expect(apiKeysService.findByKey).not.toHaveBeenCalled();
    });

    it('should throw UnauthorizedException for invalid API key', async () => {
      request = buildMockRequest({ ...request });
      mockContext = createMockExecutionContext({ request });
      vi.spyOn(apiKeysService, 'findByKey').mockResolvedValue(null);

      await expect(guard.canActivate(mockContext)).rejects.toThrow(
        new UnauthorizedException('Invalid or expired API key'),
      );
    });

    it('rejects a revoked key because findByKey only returns active rows', async () => {
      request = buildMockRequest({ ...request });
      mockContext = createMockExecutionContext({ request });
      vi.spyOn(apiKeysService, 'findByKey').mockResolvedValue(null);

      await expect(guard.canActivate(mockContext)).rejects.toThrow(
        new UnauthorizedException('Invalid or expired API key'),
      );
      expect(apiKeysService.findByKey).toHaveBeenCalledWith('gf_test_abc123');
      expect(apiKeysService.updateLastUsed).not.toHaveBeenCalled();
    });

    it('should throw UnauthorizedException for IP not allowed', async () => {
      mockContext = createMockExecutionContext({ request });
      vi.spyOn(apiKeysService, 'findByKey').mockResolvedValue(mockApiKey);
      vi.spyOn(apiKeysService, 'isIpAllowed').mockReturnValue(false);

      await expect(guard.canActivate(mockContext)).rejects.toThrow(
        new UnauthorizedException('IP address not allowed'),
      );
    });

    it('rejects an MCP OAuth token replayed directly against the API', async () => {
      mockContext = createMockExecutionContext({ request });
      vi.spyOn(apiKeysService, 'findByKey').mockResolvedValue(mockApiKey);
      vi.spyOn(apiKeysService, 'isMcpOAuthSession').mockReturnValue(true);
      vi.spyOn(apiKeysService, 'hasTrustedMcpOriginProof').mockReturnValue(
        false,
      );

      await expect(guard.canActivate(mockContext)).rejects.toThrow(
        'MCP OAuth tokens are restricted to the MCP resource',
      );
      expect(apiKeysService.isIpAllowed).not.toHaveBeenCalled();
    });

    it('throws a 429 RateLimitError with Retry-After when the limit is exceeded', async () => {
      const setHeader = vi.fn();
      mockContext = createMockExecutionContext({
        request,
        response: { setHeader },
      });
      vi.spyOn(apiKeysService, 'findByKey').mockResolvedValue(mockApiKey);
      vi.spyOn(apiKeysService, 'isIpAllowed').mockReturnValue(true);
      vi.spyOn(apiKeysService, 'checkRateLimit').mockResolvedValue({
        allowed: false,
        limit: 60,
        retryAfterSeconds: 30,
      });

      await expect(guard.canActivate(mockContext)).rejects.toMatchObject({
        errorCode: 'RATE_LIMIT_EXCEEDED',
        status: HttpStatus.TOO_MANY_REQUESTS,
      });
      expect(setHeader).toHaveBeenCalledWith('Retry-After', '30');
    });

    it('should throw UnauthorizedException for insufficient permissions', async () => {
      mockContext = createMockExecutionContext({ request });
      vi.spyOn(apiKeysService, 'findByKey').mockResolvedValue(mockApiKey);
      vi.spyOn(apiKeysService, 'isIpAllowed').mockReturnValue(true);
      vi.spyOn(apiKeysService, 'checkRateLimit').mockResolvedValue({
        allowed: true,
        limit: 60,
        retryAfterSeconds: 0,
      });
      vi.spyOn(reflector, 'getAllAndOverride').mockReturnValue([
        'images:create',
      ]);
      vi.spyOn(apiKeysService, 'hasScope').mockReturnValue(false);

      await expect(guard.canActivate(mockContext)).rejects.toThrow(
        new UnauthorizedException('Insufficient permissions'),
      );
    });

    it('should return true for valid API key with required scopes', async () => {
      mockContext = createMockExecutionContext({ request });
      vi.spyOn(apiKeysService, 'findByKey').mockResolvedValue(mockApiKey);
      vi.spyOn(apiKeysService, 'isIpAllowed').mockReturnValue(true);
      vi.spyOn(apiKeysService, 'checkRateLimit').mockResolvedValue({
        allowed: true,
        limit: 60,
        retryAfterSeconds: 0,
      });
      vi.spyOn(reflector, 'getAllAndOverride').mockReturnValue([
        'videos:create',
      ]);
      vi.spyOn(apiKeysService, 'hasScope').mockReturnValue(true);
      vi.spyOn(apiKeysService, 'updateLastUsed').mockResolvedValue(undefined);

      const result = await guard.canActivate(mockContext);

      // Get the actual request object that the guard mutated
      const mutatedRequest = mockContext.switchToHttp().getRequest();
      expect(result).toBe(true);
      expect(mutatedRequest.user).toEqual({
        actionOrigin: ActionOrigin.API,
        apiKeyId: mockApiKey.id.toString(),
        canSwitchOrganizations: false,
        mcpAccessMode: 'standard',
        // #5219: brandId is a resolved brand, never the organization id (the
        // prior bug here) — this key has no valid default brand, so it falls
        // back to some brand in the org.
        brandId: mockFallbackBrandId,
        id: mockApiKey.userId.toString(),
        isApiKey: true,
        isSuperAdmin: false,
        organizationId: mockApiKey.organizationId.toString(),
        scopes: mockApiKey.scopes,
        userId: mockApiKey.userId.toString(),
      });
      expect(apiKeysService.resolveValidDefaultBrandId).toHaveBeenCalledWith(
        mockApiKey.organizationId,
        mockApiKey.defaultBrandId,
      );
      expect(apiKeysService.updateLastUsed).toHaveBeenCalledWith(
        mockApiKey.id.toString(),
        '192.168.1.1',
      );
    });

    it('acts in the organization a switchable session moved to', async () => {
      const switchedOrganizationId = testId('org', 9);
      mockContext = createMockExecutionContext({ request });
      vi.spyOn(apiKeysService, 'findByKey').mockResolvedValue(mockApiKey);
      vi.spyOn(apiKeysService, 'isIpAllowed').mockReturnValue(true);
      vi.spyOn(apiKeysService, 'checkRateLimit').mockResolvedValue({
        allowed: true,
        limit: 60,
        retryAfterSeconds: 0,
      });
      vi.spyOn(reflector, 'getAllAndOverride').mockReturnValue(null);
      vi.spyOn(apiKeysService, 'updateLastUsed').mockResolvedValue(undefined);
      vi.spyOn(apiKeysService, 'canSwitchOrganizations').mockReturnValue(true);
      vi.spyOn(
        apiKeysService,
        'resolveEffectiveOrganizationId',
      ).mockResolvedValue(switchedOrganizationId);

      await guard.canActivate(mockContext);

      const mutatedRequest = mockContext.switchToHttp().getRequest();
      expect(mutatedRequest.user).toMatchObject({
        canSwitchOrganizations: true,
        organizationId: switchedOrganizationId,
        userId: mockApiKey.userId.toString(),
      });
      // Tier and brand follow the organization in use; the key row is untouched.
      expect(apiKeysService.checkRateLimit).toHaveBeenCalledWith({
        ...mockApiKey,
        organizationId: switchedOrganizationId,
      });
      expect(apiKeysService.resolveValidDefaultBrandId).toHaveBeenCalledWith(
        switchedOrganizationId,
        mockApiKey.defaultBrandId,
      );
      expect(apiKeysService.resolveAnyBrandId).toHaveBeenCalledWith(
        switchedOrganizationId,
      );
      expect(apiKeysService.resolveActionOrigin).toHaveBeenCalledWith(
        mockApiKey,
      );
    });

    it("resolves brandId from the key's validated default brand, not the organization id (#5219)", async () => {
      mockContext = createMockExecutionContext({ request });
      const mockValidatedDefaultBrandId = testId('brand', 2);
      vi.spyOn(apiKeysService, 'findByKey').mockResolvedValue({
        ...mockApiKey,
        defaultBrandId: mockValidatedDefaultBrandId,
      });
      vi.spyOn(apiKeysService, 'isIpAllowed').mockReturnValue(true);
      vi.spyOn(apiKeysService, 'checkRateLimit').mockResolvedValue({
        allowed: true,
        limit: 60,
        retryAfterSeconds: 0,
      });
      vi.spyOn(reflector, 'getAllAndOverride').mockReturnValue(null);
      vi.spyOn(apiKeysService, 'updateLastUsed').mockResolvedValue(undefined);
      vi.spyOn(apiKeysService, 'resolveValidDefaultBrandId').mockResolvedValue(
        mockValidatedDefaultBrandId,
      );

      await guard.canActivate(mockContext);

      const mutatedRequest = mockContext.switchToHttp().getRequest();
      expect(mutatedRequest.user.brandId).toBe(mockValidatedDefaultBrandId);
      expect(mutatedRequest.user.brandId).not.toBe(
        mockApiKey.organizationId.toString(),
      );
      // The validated default brand resolved — no need for the "any brand in
      // the org" fallback.
      expect(apiKeysService.resolveAnyBrandId).not.toHaveBeenCalled();
    });

    it('puts an operator key on the admin connector, whatever the key service reads', async () => {
      request = buildMockRequest({ ...request, method: 'GET' });
      mockContext = createMockExecutionContext({ request });
      vi.spyOn(apiKeysService, 'findByKey').mockResolvedValue({
        ...mockApiKey,
        metadata: { kind: 'operator', operatorAccess: 'read' },
        scopes: ['admin'],
      });
      vi.spyOn(apiKeysService, 'isIpAllowed').mockReturnValue(true);
      vi.spyOn(apiKeysService, 'checkRateLimit').mockResolvedValue({
        allowed: true,
        limit: 60,
        retryAfterSeconds: 0,
      });
      vi.spyOn(reflector, 'getAllAndOverride').mockImplementation(
        (key: unknown) => (key === 'mcpOperatorAccess' ? true : undefined),
      );
      vi.spyOn(apiKeysService, 'updateLastUsed').mockResolvedValue(undefined);

      await guard.canActivate(mockContext);

      expect(mockContext.switchToHttp().getRequest().user).toMatchObject({
        isApiKey: true,
        isSuperAdmin: false,
        mcpAccessMode: 'admin',
        scopes: ['admin'],
      });
    });

    it('should return true for valid API key without required scopes', async () => {
      mockContext = createMockExecutionContext({ request });
      vi.spyOn(apiKeysService, 'findByKey').mockResolvedValue(mockApiKey);
      vi.spyOn(apiKeysService, 'isIpAllowed').mockReturnValue(true);
      vi.spyOn(apiKeysService, 'checkRateLimit').mockResolvedValue({
        allowed: true,
        limit: 60,
        retryAfterSeconds: 0,
      });
      vi.spyOn(reflector, 'getAllAndOverride').mockReturnValue(null);
      vi.spyOn(apiKeysService, 'updateLastUsed').mockResolvedValue(undefined);

      const result = await guard.canActivate(mockContext);

      expect(result).toBe(true);
      expect(apiKeysService.hasScope).not.toHaveBeenCalled();
    });

    it('should handle ApiKey authorization type', async () => {
      request = buildMockRequest({
        ...request,
        headers: { authorization: 'ApiKey gf_test_abc123' },
      });
      mockContext = createMockExecutionContext({ request });
      vi.spyOn(apiKeysService, 'findByKey').mockResolvedValue(mockApiKey);
      vi.spyOn(apiKeysService, 'isIpAllowed').mockReturnValue(true);
      vi.spyOn(apiKeysService, 'checkRateLimit').mockResolvedValue({
        allowed: true,
        limit: 60,
        retryAfterSeconds: 0,
      });
      vi.spyOn(reflector, 'getAllAndOverride').mockReturnValue(null);
      vi.spyOn(apiKeysService, 'updateLastUsed').mockResolvedValue(undefined);

      const result = await guard.canActivate(mockContext);

      expect(result).toBe(true);
    });

    it('should use connection.remoteAddress when ip is not available', async () => {
      request = buildMockRequest({
        connection: { remoteAddress: '192.168.1.2' },
        headers: { authorization: 'Bearer gf_test_abc123' },
        ip: undefined,
        user: null,
      });
      mockContext = createMockExecutionContext({ request });
      vi.spyOn(apiKeysService, 'findByKey').mockResolvedValue(mockApiKey);
      vi.spyOn(apiKeysService, 'isIpAllowed').mockReturnValue(true);
      vi.spyOn(apiKeysService, 'checkRateLimit').mockResolvedValue({
        allowed: true,
        limit: 60,
        retryAfterSeconds: 0,
      });
      vi.spyOn(reflector, 'getAllAndOverride').mockReturnValue(null);
      vi.spyOn(apiKeysService, 'updateLastUsed').mockResolvedValue(undefined);

      const result = await guard.canActivate(mockContext);

      expect(result).toBe(true);
      expect(apiKeysService.updateLastUsed).toHaveBeenCalledWith(
        mockApiKey.id.toString(),
        '192.168.1.2',
      );
    });
  });
});
