import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { ApiKeysController } from '@api/collections/api-keys/controllers/api-keys.controller';
import type { CreateApiKeyDto } from '@api/collections/api-keys/dto/create-api-key.dto';
import type { UpdateApiKeyDto } from '@api/collections/api-keys/dto/update-api-key.dto';
import { type ApiKey } from '@api/collections/api-keys/schemas/api-key.schema';
import { ApiKeysService } from '@api/collections/api-keys/services/api-keys.service';
import { McpConnectionVerificationService } from '@api/collections/api-keys/services/mcp-connection-verification.service';
import type { BaseQueryDto } from '@api/helpers/dto/base-query.dto';
import { ApiAccessGuard } from '@api/helpers/guards/api-access/api-access.guard';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { delegateFindOneSelect } from '@api-test/mocks/service.mocks';
import {
  ActionOrigin,
  API_KEY_ACTION_ORIGIN_METADATA_KEY,
  API_KEY_ACTION_ORIGIN_PROOF_METADATA_KEY,
  ApiKeyCategory,
} from '@genfeedai/contracts';
import { CONNECT_GENFEED_VERIFICATION_METADATA_KEY } from '@genfeedai/contracts/constants';
import { PRISMA_MODEL_METADATA } from '@genfeedai/prisma/testing';
import { testId } from '@helpers/testing/test-id.helper';
import { HttpException } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import type { Request } from 'express';

const userId = testId('user');
const organizationId = testId('org');
const brandId = testId('brand');
const apiKeyId = testId('apikey');
const rotatedApiKeyId = testId('apikey', 2);

describe('ApiKeysController', () => {
  let controller: ApiKeysController;
  let service: ApiKeysService;

  const mockRequest = {} as Request;

  const mockUser: User = {
    brandId,
    organizationId,
    userId,
  } as unknown as User;

  const mockApiKey: ApiKey = {
    allowedIps: [],
    category: ApiKeyCategory.GENFEEDAI,
    createdAt: new Date(),
    defaultBrandId: null,
    description: 'A test API key',
    expiresAt: new Date(Date.now() + 86400000),
    id: apiKeyId,
    isRevoked: false,
    key: 'hashed_key_value',
    keyFingerprint: null,
    keyLastFour: null,
    label: 'Test API Key',
    lastUsedAt: null,
    lastUsedIp: null,
    metadata: null,
    organizationId,
    rateLimit: null,
    revokedAt: null,
    scopes: ['read', 'write'],
    updatedAt: new Date(),
    usageCount: 0,
    userId,
  };

  const mockApiKeysService = {
    create: vi.fn(),
    createWithKey: vi.fn(),
    findAll: vi.fn(),
    findByKey: vi.fn(),
    findOne: vi.fn(),
    findOneSelect: delegateFindOneSelect(),
    patch: vi.fn(),
    resolveActionOrigin: vi.fn().mockReturnValue(ActionOrigin.API),
    resolveLiveAllowedBrandIds: async (
      _organizationId: string,
      brandIds: readonly string[],
    ) => brandIds.filter((brandId) => brandId !== 'deleted-brand'),
    resolveValidDefaultBrandId: async (
      _organizationId: string,
      brandId: string | null | undefined,
    ) => brandId ?? undefined,
    resolveRotationBrandReach:
      ApiKeysService.prototype.resolveRotationBrandReach,
    remove: vi.fn(),
    revoke: vi.fn(),
    rotateWithKey: vi.fn(),
  };
  const mockMcpConnectionVerificationService = {
    verify: vi.fn(),
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [ApiKeysController],
      providers: [
        {
          provide: ApiKeysService,
          useValue: mockApiKeysService,
        },
        {
          provide: McpConnectionVerificationService,
          useValue: mockMcpConnectionVerificationService,
        },
      ],
    })
      .overrideGuard(RolesGuard)
      .useValue({ canActivate: () => true })
      .overrideGuard(ApiAccessGuard)
      .useValue({ canActivate: () => true })
      .compile();

    controller = module.get<ApiKeysController>(ApiKeysController);
    service = module.get<ApiKeysService>(ApiKeysService);
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });

  describe('create', () => {
    it('should create an API key', async () => {
      const createApiKeyDto: CreateApiKeyDto = {
        category: ApiKeyCategory.GENFEEDAI,
        description: 'A test API key',
        label: 'Test API Key',
        scopes: ['read', 'write'],
      };

      mockApiKeysService.findAll.mockResolvedValue({
        docs: [],
        limit: 100,
        page: 1,
        totalDocs: 0,
        totalPages: 0,
      });

      const plainKey = 'plain_api_key_12345';
      mockApiKeysService.createWithKey.mockResolvedValue({
        apiKey: { ...mockApiKey, toObject: () => mockApiKey },
        plainKey,
      });

      const result = await controller.create(
        mockRequest,
        mockUser,
        createApiKeyDto,
      );

      expect(service.createWithKey).toHaveBeenCalled();
      expect(result).toBeDefined();
    });

    it('should throw error when API key limit reached', async () => {
      const createApiKeyDto: CreateApiKeyDto = {
        category: ApiKeyCategory.GENFEEDAI,
        description: 'A test API key',
        label: 'Test API Key',
        scopes: ['read', 'write'],
      };

      mockApiKeysService.findAll.mockResolvedValue({
        docs: Array(10).fill(mockApiKey),
        limit: 100,
        page: 1,
        totalDocs: 10,
        totalPages: 1,
      });

      await expect(
        controller.create(mockRequest, mockUser, createApiKeyDto),
      ).rejects.toThrow(HttpException);
    });

    it('strips caller-supplied action origin metadata', async () => {
      const createApiKeyDto = {
        category: ApiKeyCategory.GENFEEDAI,
        label: 'Spoofed MCP key',
        metadata: {
          [API_KEY_ACTION_ORIGIN_METADATA_KEY]: 'mcp',
          [API_KEY_ACTION_ORIGIN_PROOF_METADATA_KEY]: 'spoofed-proof',
          [CONNECT_GENFEED_VERIFICATION_METADATA_KEY]: {
            lastVerifiedAt: '2026-07-28T00:00:00.000Z',
            transport: 'streamable-http',
          },
          kind: 'mcp-oauth-session',
          mcpAccessMode: 'claude',
          resource: 'https://mcp.genfeed.ai/mcp/claude',
          grantId: 'forged-grant',
          clientName: 'forged-client',
          purpose: 'automation',
        },
        scopes: ['read'],
      } as CreateApiKeyDto;
      mockApiKeysService.findAll.mockResolvedValue({
        docs: [],
        limit: 100,
        page: 1,
        totalDocs: 0,
        totalPages: 0,
      });
      mockApiKeysService.createWithKey.mockResolvedValue({
        apiKey: mockApiKey,
        plainKey: 'plain_api_key_12345',
      });

      const res212 = await controller.create(
        mockRequest,
        mockUser,
        createApiKeyDto,
      );
      expect(res212.data).toMatchObject({
        attributes: { key: 'plain_api_key_12345' },
        type: 'api-key-full',
      });

      expect(service.createWithKey).toHaveBeenCalledWith(
        expect.objectContaining({
          metadata: { purpose: 'automation' },
        }),
      );
    });
  });

  describe('findAll', () => {
    it('should return array of API keys', async () => {
      const apiKeys = [mockApiKey];
      mockApiKeysService.findAll.mockResolvedValue({
        docs: apiKeys,
        limit: 10,
        page: 1,
        totalDocs: 1,
        totalPages: 1,
      });

      const query: BaseQueryDto = {
        isDeleted: false,
        limit: 10,
        page: 1,
        sort: 'createdAt: -1',
      };

      const result = await controller.findAll(mockRequest, mockUser, query);

      expect(service.findAll).toHaveBeenCalled();
      expect(result).toBeDefined();
    });

    it('should filter by label', async () => {
      mockApiKeysService.findAll.mockResolvedValue({
        docs: [mockApiKey],
        limit: 10,
        page: 1,
        totalDocs: 1,
        totalPages: 1,
      });

      const query = {
        isDeleted: false,
        label: 'Test',
        limit: 10,
        page: 1,
        sort: 'createdAt: -1',
      } as unknown as BaseQueryDto;

      const result = await controller.findAll(mockRequest, mockUser, query);

      expect(service.findAll).toHaveBeenCalled();
      expect(result.data).toBeDefined();
    });

    it('should filter by search across label and description', async () => {
      const mcpKey = { ...mockApiKey, label: 'MCP Key' };
      mockApiKeysService.findAll.mockResolvedValue({
        docs: [mcpKey],
        limit: 100,
        page: 1,
        totalDocs: 1,
        totalPages: 1,
      });

      const query = {
        isDeleted: false,
        limit: 100,
        page: 1,
        search: 'mcp',
        sort: 'createdAt: -1',
      } as unknown as BaseQueryDto;

      const result = await controller.findAll(mockRequest, mockUser, query);

      expect(service.findAll).toHaveBeenCalled();
      expect(result.data).toBeDefined();
    });
  });

  describe('findOne', () => {
    it('should return an API key by id', async () => {
      const id = apiKeyId;
      mockApiKeysService.findOne.mockResolvedValue(mockApiKey);

      const result = await controller.findOne(mockRequest, mockUser, id);

      expect(service.findOne).toHaveBeenCalled();
      expect(result).toBeDefined();
    });

    it('should throw NotFoundException when API key not found', async () => {
      const id = apiKeyId;
      mockApiKeysService.findOne.mockResolvedValue(null);

      await expect(
        controller.findOne(mockRequest, mockUser, id),
      ).rejects.toThrow(HttpException);
    });
  });

  describe('verifyMcpConnection', () => {
    it('delegates a bounded verification with canonical user scope', async () => {
      mockMcpConnectionVerificationService.verify.mockResolvedValue({
        keyId: mockApiKey.id,
        publishing: { connectedAccountCount: 1, isReady: true },
        status: 'connected',
        verifiedAt: '2026-07-18T12:00:00.000Z',
      });

      const result = await controller.verifyMcpConnection(
        mockUser,
        mockApiKey.id,
        { key: 'gf_test_secret-value' },
      );

      expect(mockMcpConnectionVerificationService.verify).toHaveBeenCalledWith({
        apiKeyId: mockApiKey.id,
        organizationId: mockUser.organizationId,
        plainKey: 'gf_test_secret-value',
        userId: mockUser.userId,
      });
      expect(result).toMatchObject({ status: 'connected' });
    });
  });

  describe('update', () => {
    it('should update an API key', async () => {
      const id = apiKeyId;
      const updateApiKeyDto: UpdateApiKeyDto = {
        isDeleted: false,
        label: 'Updated API Key',
      };

      mockApiKeysService.findOne.mockResolvedValue(mockApiKey);
      const updatedKey = { ...mockApiKey, ...updateApiKeyDto };
      mockApiKeysService.patch.mockResolvedValue(updatedKey);

      const result = await controller.update(
        mockRequest,
        mockUser,
        id,
        updateApiKeyDto,
      );

      expect(service.patch).toHaveBeenCalledWith(id, updateApiKeyDto);
      expect(result).toBeDefined();
    });

    it('should throw NotFoundException when API key not found', async () => {
      const id = apiKeyId;
      const updateApiKeyDto: UpdateApiKeyDto = {
        isDeleted: false,
        label: 'Updated API Key',
      };

      mockApiKeysService.findOne.mockResolvedValue(null);

      await expect(
        controller.update(mockRequest, mockUser, id, updateApiKeyDto),
      ).rejects.toThrow(HttpException);
    });

    it('strips caller-supplied action origin from metadata updates', async () => {
      const id = apiKeyId;
      mockApiKeysService.findOne.mockResolvedValue(mockApiKey);
      mockApiKeysService.patch.mockResolvedValue(mockApiKey);

      const res382 = await controller.update(mockRequest, mockUser, id, {
        metadata: {
          [API_KEY_ACTION_ORIGIN_METADATA_KEY]: 'mcp',
          [API_KEY_ACTION_ORIGIN_PROOF_METADATA_KEY]: 'spoofed-proof',
          [CONNECT_GENFEED_VERIFICATION_METADATA_KEY]: {
            lastVerifiedAt: '2026-07-28T00:00:00.000Z',
            transport: 'streamable-http',
          },
          purpose: 'automation',
        },
      });
      expect(res382.data).toMatchObject({ type: 'api-key' });
      expect(res382.data?.attributes).not.toHaveProperty('key');

      expect(service.patch).toHaveBeenCalledWith(id, {
        metadata: { purpose: 'automation' },
      });
    });

    it('preserves server verification while rejecting a replacement marker', async () => {
      const id = apiKeyId;
      const serverVerification = {
        lastVerifiedAt: '2026-07-27T23:00:00.000Z',
        transport: 'streamable-http',
      };
      mockApiKeysService.findOne.mockResolvedValue({
        ...mockApiKey,
        metadata: {
          [CONNECT_GENFEED_VERIFICATION_METADATA_KEY]: serverVerification,
        },
      });
      mockApiKeysService.patch.mockResolvedValue(mockApiKey);

      const res413 = await controller.update(mockRequest, mockUser, id, {
        metadata: {
          [CONNECT_GENFEED_VERIFICATION_METADATA_KEY]: {
            lastVerifiedAt: '2099-01-01T00:00:00.000Z',
            transport: 'streamable-http',
          },
          purpose: 'desktop',
        },
      });
      expect(res413.data).toMatchObject({ type: 'api-key' });
      expect(res413.data?.attributes).not.toHaveProperty('key');

      expect(service.patch).toHaveBeenCalledWith(id, {
        metadata: {
          [CONNECT_GENFEED_VERIFICATION_METADATA_KEY]: serverVerification,
          purpose: 'desktop',
        },
      });
    });

    it('preserves an already-verified server origin on metadata updates', async () => {
      const id = apiKeyId;
      const signedCliKey = {
        ...mockApiKey,
        metadata: {
          [API_KEY_ACTION_ORIGIN_METADATA_KEY]: ActionOrigin.CLI,
          [API_KEY_ACTION_ORIGIN_PROOF_METADATA_KEY]: 'signed-proof',
        },
      };
      mockApiKeysService.findOne.mockResolvedValue(signedCliKey);
      mockApiKeysService.patch.mockResolvedValue(signedCliKey);
      mockApiKeysService.resolveActionOrigin.mockReturnValueOnce(
        ActionOrigin.CLI,
      );

      const res446 = await controller.update(mockRequest, mockUser, id, {
        metadata: { purpose: 'desktop' },
      });
      expect(res446.data).toMatchObject({ type: 'api-key' });
      expect(res446.data?.attributes).not.toHaveProperty('key');

      expect(service.patch).toHaveBeenCalledWith(id, {
        metadata: {
          [API_KEY_ACTION_ORIGIN_METADATA_KEY]: ActionOrigin.CLI,
          [API_KEY_ACTION_ORIGIN_PROOF_METADATA_KEY]: 'signed-proof',
          purpose: 'desktop',
        },
      });
    });
  });

  describe('revoke', () => {
    it('should revoke an API key', async () => {
      const id = apiKeyId;
      mockApiKeysService.findOne.mockResolvedValue(mockApiKey);
      const revokedKey = { ...mockApiKey, isRevoked: true };
      mockApiKeysService.revoke.mockResolvedValue(revokedKey);

      const result = await controller.revoke(mockRequest, mockUser, id);

      expect(service.revoke).toHaveBeenCalledWith(id);
      expect(result).toBeDefined();
    });

    it('should throw NotFoundException when API key not found', async () => {
      const id = apiKeyId;
      mockApiKeysService.findOne.mockResolvedValue(null);

      await expect(
        controller.revoke(mockRequest, mockUser, id),
      ).rejects.toThrow(HttpException);
    });
  });

  describe('rotate', () => {
    it('should revoke the old key and create a replacement with the same settings', async () => {
      const id = apiKeyId;
      const plainKey = 'plain_rotated_api_key_12345';
      const rotatedKey = {
        ...mockApiKey,
        _id: rotatedApiKeyId,
        id: rotatedApiKeyId,
        label: mockApiKey.label,
      };

      mockApiKeysService.findOne.mockResolvedValue(mockApiKey);
      mockApiKeysService.rotateWithKey.mockResolvedValue({
        apiKey: rotatedKey,
        plainKey,
      });

      const result = await controller.rotate(mockRequest, mockUser, id);

      expect(service.findOne).toHaveBeenCalledWith({
        id,
        isRevoked: false,
        organizationId,
        userId,
      });
      expect(service.rotateWithKey).toHaveBeenCalledWith(
        id,
        expect.objectContaining({
          category: mockApiKey.category,
          description: mockApiKey.description,
          label: mockApiKey.label,
          organizationId,
          scopes: mockApiKey.scopes,
          userId,
        }),
      );
      expect(service.revoke).not.toHaveBeenCalled();
      expect(service.createWithKey).not.toHaveBeenCalled();
      expect(result).toBeDefined();
    });

    it('does not carry connection verification onto a replacement key', async () => {
      const id = apiKeyId;
      mockApiKeysService.findOne.mockResolvedValue({
        ...mockApiKey,
        metadata: {
          [CONNECT_GENFEED_VERIFICATION_METADATA_KEY]: {
            lastVerifiedAt: '2026-07-27T23:00:00.000Z',
            transport: 'streamable-http',
          },
          purpose: 'desktop',
        },
      });
      mockApiKeysService.rotateWithKey.mockResolvedValue({
        apiKey: mockApiKey,
        plainKey: 'plain_rotated_api_key_12345',
      });

      const res541 = await controller.rotate(mockRequest, mockUser, id);
      expect(res541.data).toMatchObject({
        attributes: { key: 'plain_rotated_api_key_12345' },
        type: 'api-key-full',
      });

      expect(service.rotateWithKey).toHaveBeenCalledWith(
        id,
        expect.objectContaining({
          metadata: { purpose: 'desktop' },
        }),
      );
    });

    it('keeps the live brand limit and default brand on a replacement key', async () => {
      mockApiKeysService.findOne.mockResolvedValue({
        ...mockApiKey,
        defaultBrandId: 'brand-own',
        metadata: { allowedBrandIds: ['brand-own', 'deleted-brand'] },
      });
      mockApiKeysService.rotateWithKey.mockResolvedValue({
        apiKey: mockApiKey,
        plainKey: 'plain_rotated_api_key_12345',
      });

      const res562 = await controller.rotate(mockRequest, mockUser, apiKeyId);
      expect(res562.data).toMatchObject({
        attributes: { key: 'plain_rotated_api_key_12345' },
        type: 'api-key-full',
      });

      expect(service.rotateWithKey).toHaveBeenCalledWith(
        apiKeyId,
        expect.objectContaining({
          allowedBrandIds: ['brand-own'],
          defaultBrandId: 'brand-own',
          metadata: {},
        }),
      );
    });

    it('refuses to rotate a key whose every allowed brand was deleted', async () => {
      mockApiKeysService.findOne.mockResolvedValue({
        ...mockApiKey,
        metadata: { allowedBrandIds: ['deleted-brand'] },
      });

      await expect(
        controller.rotate(mockRequest, mockUser, apiKeyId),
      ).rejects.toThrow('Every brand this API key was limited to');
    });

    it('should throw NotFoundException when rotating a missing key', async () => {
      const id = apiKeyId;
      mockApiKeysService.findOne.mockResolvedValue(null);

      await expect(
        controller.rotate(mockRequest, mockUser, id),
      ).rejects.toThrow(HttpException);
      expect(service.revoke).not.toHaveBeenCalled();
      expect(service.createWithKey).not.toHaveBeenCalled();
      expect(service.rotateWithKey).not.toHaveBeenCalled();
    });
  });

  describe('organization authorization', () => {
    const otherOrganizationId = testId('org', 2);
    const activeKey = {
      ...mockApiKey,
      id: apiKeyId,
      organizationId,
      userId,
    };
    const foreignKey = {
      ...activeKey,
      id: rotatedApiKeyId,
      organizationId: otherOrganizationId,
    };
    const revokedKey = {
      ...activeKey,
      id: testId('apikey', 3),
      isRevoked: true,
    };
    const rows = [activeKey, foreignKey, revokedKey];
    const apiKeyFields = new Set([
      ...PRISMA_MODEL_METADATA.ApiKey.allFields,
      ...PRISMA_MODEL_METADATA.ApiKey.listFields,
    ]);
    const matches = (row: typeof activeKey, where: Record<string, unknown>) => {
      for (const field of Object.keys(where)) {
        expect(
          apiKeyFields.has(field),
          `Prisma.ApiKey has no ${field} field`,
        ).toBe(true);
      }
      return Object.entries(where).every(
        ([field, value]) => row[field as keyof typeof row] === value,
      );
    };

    beforeEach(() => {
      mockApiKeysService.findOne.mockImplementation(
        async (where: Record<string, unknown>) =>
          rows.find((row) => matches(row, where)) ?? null,
      );
      mockApiKeysService.findAll.mockImplementation(
        async ({ where }: { where: Record<string, unknown> }) => {
          const docs = rows.filter((row) => matches(row, where));
          return {
            docs,
            limit: 100,
            page: 1,
            totalDocs: docs.length,
            totalPages: 1,
          };
        },
      );
    });

    it('lists only active keys belonging to the user in the authenticated organization', async () => {
      const result = await controller.findAll(mockRequest, mockUser, {
        isDeleted: false,
        limit: 100,
        page: 1,
        sort: 'createdAt: -1',
      });
      expect(service.findAll).toHaveBeenCalledWith(
        {
          orderBy: { createdAt: -1 },
          where: {
            isRevoked: false,
            organizationId,
            userId,
          },
        },
        { limit: 100, page: 1 },
      );
      expect(result.data).toHaveLength(1);
      expect(result.data[0]).toMatchObject({ id: apiKeyId });
    });

    it('counts the creation limit only in the authenticated organization', async () => {
      const foreignRows = Array.from({ length: 10 }, (_, index) => ({
        ...foreignKey,
        id: `foreign-${index}`,
      }));
      mockApiKeysService.findAll.mockImplementation(
        async ({ where }: { where: Record<string, unknown> }) => {
          const docs = foreignRows.filter((row) => matches(row, where));
          return {
            docs,
            limit: 100,
            page: 1,
            totalDocs: docs.length,
            totalPages: 1,
          };
        },
      );
      mockApiKeysService.createWithKey.mockResolvedValue({
        apiKey: activeKey,
        plainKey: 'new-key',
      });
      const res695 = await controller.create(mockRequest, mockUser, {
        category: ApiKeyCategory.GENFEEDAI,
        label: 'New key',
        scopes: ['read'],
      });
      expect(res695.data).toMatchObject({
        attributes: { key: 'new-key' },
        type: 'api-key-full',
      });
      expect(service.findAll).toHaveBeenCalledWith(
        {
          where: {
            isRevoked: false,
            organizationId,
            userId,
          },
        },
        { limit: 100, page: 1 },
      );
      expect(service.createWithKey).toHaveBeenCalledWith(
        expect.objectContaining({ organizationId, userId }),
      );
    });

    it.each(['findOne', 'update', 'revoke', 'rotate'] as const)(
      'rejects foreign keys before %s can expose or mutate them',
      async (operation) => {
        for (const key of [foreignKey]) {
          const result =
            operation === 'update'
              ? controller.update(mockRequest, mockUser, key.id, {
                  isDeleted: false,
                  label: 'Hijacked',
                })
              : controller[operation](mockRequest, mockUser, key.id);
          await expect(result).rejects.toThrow(HttpException);
          expect(service.findOne).toHaveBeenLastCalledWith({
            id: key.id,
            organizationId,
            userId,
            ...(['revoke', 'rotate'].includes(operation)
              ? { isRevoked: false }
              : {}),
          });
        }
        expect(service.patch).not.toHaveBeenCalled();
        expect(service.revoke).not.toHaveBeenCalled();
        expect(service.rotateWithKey).not.toHaveBeenCalled();
      },
    );
    it.each(['revoke', 'rotate'] as const)(
      'rejects revoked keys before %s',
      async (operation) => {
        await expect(
          controller[operation](mockRequest, mockUser, revokedKey.id),
        ).rejects.toThrow(HttpException);
        expect(service.findOne).toHaveBeenCalledWith({
          id: revokedKey.id,
          isRevoked: false,
          organizationId,
          userId,
        });
        expect(service.revoke).not.toHaveBeenCalled();
        expect(service.rotateWithKey).not.toHaveBeenCalled();
      },
    );
  });

  describe('validate', () => {
    it('should validate an API key', async () => {
      const key = 'test_api_key';
      mockApiKeysService.findByKey.mockResolvedValue(mockApiKey);

      const result = await controller.validate({ key });

      expect(service.findByKey).toHaveBeenCalledWith(key);
      expect(result.valid).toBe(true);
      expect(result.label).toBe(mockApiKey.label);
    });

    it('should return invalid for non-existent key', async () => {
      const key = 'invalid_key';
      mockApiKeysService.findByKey.mockResolvedValue(null);

      const result = await controller.validate({ key });

      expect(result.valid).toBe(false);
    });
  });

  describe('API-key callers cannot escalate privilege', () => {
    const callerKeyId = testId('apikey', 9);
    const callerUser = {
      apiKeyId: callerKeyId,
      isApiKey: true,
      organizationId,
      scopes: ['images:read', 'videos:read'],
      userId,
    } as unknown as User;

    const mockCallerKey = (overrides: Record<string, unknown> = {}) =>
      mockApiKeysService.findOne.mockResolvedValue({
        allowedIps: [],
        expiresAt: null,
        id: callerKeyId,
        scopes: ['images:read', 'videos:read'],
        ...overrides,
      });

    beforeEach(() => {
      mockApiKeysService.findAll.mockResolvedValue({ docs: [] });
      mockApiKeysService.createWithKey.mockResolvedValue({
        apiKey: { ...mockApiKey, toObject: () => mockApiKey },
        plainKey: 'gf_new',
      });
    });

    it('rejects creating a key with a scope the caller does not hold', async () => {
      mockCallerKey();

      await expect(
        controller.create(mockRequest, callerUser, {
          category: ApiKeyCategory.GENFEEDAI,
          label: 'Escalated',
          scopes: ['images:read', 'posts:publish'],
        } as CreateApiKeyDto),
      ).rejects.toMatchObject({ status: 403 });
      expect(mockApiKeysService.createWithKey).not.toHaveBeenCalled();
    });

    it('caps omitted scopes at what the calling key holds', async () => {
      mockCallerKey();

      const res824 = await controller.create(mockRequest, callerUser, {
        category: ApiKeyCategory.GENFEEDAI,
        label: 'Default scopes',
      } as CreateApiKeyDto);
      expect(res824.data).toMatchObject({
        attributes: { key: 'gf_new' },
        type: 'api-key-full',
      });

      expect(mockApiKeysService.createWithKey).toHaveBeenCalledWith(
        expect.objectContaining({ scopes: ['images:read', 'videos:read'] }),
      );
    });

    it('allows a narrower key than the caller', async () => {
      mockCallerKey();

      const res837 = await controller.create(mockRequest, callerUser, {
        category: ApiKeyCategory.GENFEEDAI,
        label: 'Narrower',
        scopes: ['images:read'],
      } as CreateApiKeyDto);
      expect(res837.data).toMatchObject({
        attributes: { key: 'gf_new' },
        type: 'api-key-full',
      });

      expect(mockApiKeysService.createWithKey).toHaveBeenCalled();
    });

    describe('rotate', () => {
      const target = (overrides: Record<string, unknown> = {}) => ({
        ...mockApiKey,
        allowedIps: [],
        expiresAt: null,
        metadata: {},
        scopes: ['images:read'],
        ...overrides,
      });
      const rotateAs = (targetKey: unknown, callerKey: unknown) => {
        mockApiKeysService.findOne
          .mockResolvedValueOnce(targetKey)
          .mockResolvedValueOnce(callerKey);
        mockApiKeysService.rotateWithKey.mockResolvedValue({
          apiKey: mockApiKey,
          plainKey: 'gf_rotated',
        });
        return controller.rotate(mockRequest, callerUser, apiKeyId);
      };
      const callerKey = (overrides: Record<string, unknown> = {}) => ({
        allowedIps: [],
        expiresAt: null,
        id: callerKeyId,
        metadata: {},
        scopes: ['images:read', 'videos:read'],
        ...overrides,
      });

      it('rejects rotating a key with a scope the caller does not hold', async () => {
        await expect(
          rotateAs(target({ scopes: ['posts:publish'] }), callerKey()),
        ).rejects.toMatchObject({ status: 403 });
        expect(mockApiKeysService.rotateWithKey).not.toHaveBeenCalled();
      });

      it('rejects returning a secret that reaches brands the caller is limited from', async () => {
        await expect(
          rotateAs(
            target({ metadata: {} }),
            callerKey({ metadata: { allowedBrandIds: ['brand-own'] } }),
          ),
        ).rejects.toMatchObject({ status: 403 });
        await expect(
          rotateAs(
            target({ metadata: { allowedBrandIds: ['brand-own', 'brand-x'] } }),
            callerKey({ metadata: { allowedBrandIds: ['brand-own'] } }),
          ),
        ).rejects.toMatchObject({ status: 403 });
        expect(mockApiKeysService.rotateWithKey).not.toHaveBeenCalled();
      });

      it('allows rotating a key within the caller reach', async () => {
        const result = await rotateAs(
          target({ metadata: { allowedBrandIds: ['brand-own'] } }),
          callerKey({
            metadata: { allowedBrandIds: ['brand-own', 'brand-b'] },
          }),
        );

        expect(result.data).toMatchObject({
          attributes: { key: 'gf_rotated' },
        });
        expect(mockApiKeysService.rotateWithKey).toHaveBeenCalled();
      });
    });

    it('rejects widening scopes or clearing the IP allowlist on update', async () => {
      mockCallerKey({ allowedIps: ['203.0.113.7'] });

      await expect(
        controller.update(mockRequest, callerUser, callerKeyId, {
          scopes: ['posts:publish'],
        } as UpdateApiKeyDto),
      ).rejects.toMatchObject({ status: 403 });
      await expect(
        controller.update(mockRequest, callerUser, callerKeyId, {
          allowedIps: [],
          isDeleted: false,
        } as UpdateApiKeyDto),
      ).rejects.toMatchObject({ status: 403 });
      expect(mockApiKeysService.patch).not.toHaveBeenCalled();
    });

    it('rejects creating an unrestricted key from an IP-restricted or expiring key', async () => {
      mockCallerKey({
        allowedIps: ['203.0.113.7'],
        expiresAt: new Date(Date.now() + 86400000),
      });

      await expect(
        controller.create(mockRequest, callerUser, {
          category: ApiKeyCategory.GENFEEDAI,
          label: 'No limits',
          scopes: ['images:read'],
        } as CreateApiKeyDto),
      ).rejects.toMatchObject({ status: 403 });
    });

    it('treats JSON null like omitted on create instead of skipping the checks', async () => {
      mockCallerKey({ expiresAt: new Date(Date.now() + 86400000) });

      // null scopes must not fall through to the service default preset.
      mockApiKeysService.findOne.mockResolvedValueOnce({
        allowedIps: [],
        id: callerKeyId,
        scopes: ['images:read', 'videos:read'],
      });
      const res887 = await controller.create(mockRequest, callerUser, {
        category: ApiKeyCategory.GENFEEDAI,
        label: 'Null scopes',
        scopes: null,
      } as unknown as CreateApiKeyDto);
      expect(res887.data).toMatchObject({
        attributes: { key: 'gf_new' },
        type: 'api-key-full',
      });
      expect(mockApiKeysService.createWithKey).toHaveBeenCalledWith(
        expect.objectContaining({ scopes: ['images:read', 'videos:read'] }),
      );

      // null expiresAt must not mint a never-expiring key from an expiring one.
      await expect(
        controller.create(mockRequest, callerUser, {
          category: ApiKeyCategory.GENFEEDAI,
          expiresAt: null,
          label: 'Null expiry',
          scopes: ['images:read'],
        } as unknown as CreateApiKeyDto),
      ).rejects.toMatchObject({ status: 403 });
    });

    it('rejects JSON null as a way to clear scopes, IPs, or expiry on update', async () => {
      mockCallerKey({
        allowedIps: ['203.0.113.7'],
        expiresAt: new Date(Date.now() + 86400000),
      });

      for (const patch of [
        { scopes: null },
        { allowedIps: null },
        { expiresAt: null },
      ]) {
        await expect(
          controller.update(
            mockRequest,
            callerUser,
            callerKeyId,
            patch as unknown as UpdateApiKeyDto,
          ),
        ).rejects.toMatchObject({ status: 403 });
      }
      expect(mockApiKeysService.patch).not.toHaveBeenCalled();
    });

    it("checks the target key's own IP and expiry when scopes change on update", async () => {
      const siblingId = testId('apikey', 10);
      const callerKey = {
        allowedIps: ['203.0.113.7'],
        expiresAt: new Date(Date.now() + 86400000),
        id: callerKeyId,
        scopes: ['images:read', 'videos:read'],
      };
      const unrestrictedSibling = {
        allowedIps: [],
        expiresAt: null,
        id: siblingId,
        scopes: ['images:read'],
      };

      mockApiKeysService.findOne
        .mockResolvedValueOnce(unrestrictedSibling)
        .mockResolvedValueOnce(callerKey);
      await expect(
        controller.update(mockRequest, callerUser, siblingId, {
          scopes: ['videos:read'],
        } as UpdateApiKeyDto),
      ).rejects.toMatchObject({ status: 403 });
      expect(mockApiKeysService.patch).not.toHaveBeenCalled();

      // IPs already match the caller's; only the missing expiry is wrong.
      mockApiKeysService.findOne
        .mockResolvedValueOnce({
          ...unrestrictedSibling,
          allowedIps: ['203.0.113.7'],
        })
        .mockResolvedValueOnce(callerKey);
      await expect(
        controller.update(mockRequest, callerUser, siblingId, {
          scopes: ['videos:read'],
        } as UpdateApiKeyDto),
      ).rejects.toMatchObject({ status: 403 });
      expect(mockApiKeysService.patch).not.toHaveBeenCalled();

      mockApiKeysService.findOne
        .mockResolvedValueOnce({
          ...unrestrictedSibling,
          allowedIps: ['203.0.113.7'],
          expiresAt: callerKey.expiresAt,
        })
        .mockResolvedValueOnce(callerKey);
      mockApiKeysService.patch.mockResolvedValue(mockApiKey);
      const res977 = await controller.update(
        mockRequest,
        callerUser,
        siblingId,
        {
          scopes: ['videos:read'],
        } as UpdateApiKeyDto,
      );
      expect(res977.data).toMatchObject({ type: 'api-key' });
      expect(mockApiKeysService.patch).toHaveBeenCalled();
    });

    it('does not constrain session-authenticated callers', async () => {
      const res984 = await controller.create(mockRequest, mockUser, {
        category: ApiKeyCategory.GENFEEDAI,
        label: 'Session key',
        scopes: ['posts:publish'],
      } as CreateApiKeyDto);
      expect(res984.data).toMatchObject({
        attributes: { key: 'gf_new' },
        type: 'api-key-full',
      });

      expect(mockApiKeysService.createWithKey).toHaveBeenCalled();
      expect(mockApiKeysService.findOne).not.toHaveBeenCalled();
    });
  });
});
