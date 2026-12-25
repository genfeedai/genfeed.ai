import { createHmac } from 'node:crypto';
import type { CreateApiKeyDto } from '@api/collections/api-keys/dto/create-api-key.dto';
import type { ApiKeyDocument } from '@api/collections/api-keys/schemas/api-key.schema';
import { ApiKeysService } from '@api/collections/api-keys/services/api-keys.service';
import {
  ActionOrigin,
  API_KEY_ACTION_ORIGIN_METADATA_KEY,
  API_KEY_ACTION_ORIGIN_PROOF_METADATA_KEY,
  ApiKeyCategory,
} from '@genfeedai/contracts';
import {
  CONNECT_GENFEED_VERIFICATION_METADATA_KEY,
  MCP_ACTIVE_ORGANIZATION_METADATA_KEY,
  MCP_CAN_SWITCH_ORGANIZATIONS_METADATA_KEY,
  MCP_MODULE_SCOPES,
} from '@genfeedai/contracts/constants';
import { getMcpSupportedScopes } from '@genfeedai/helpers/integrations/mcp-resource.helper';
import {
  BadRequestException,
  InternalServerErrorException,
} from '@nestjs/common';

type MockFn = ReturnType<typeof vi.fn>;

type ApiKeysServiceHarness = Omit<
  ApiKeysService,
  'createWithKey' | 'revoke'
> & {
  createWithKey: MockFn;
  revoke: MockFn;
};

type ApiKeysValidationHarness = Omit<ApiKeysService, 'create'> & {
  create: MockFn;
};

/**
 * Harness that leaves createWithKey/assertValidScopes REAL (only stubs the
 * downstream BaseService.create + key-gen helpers) so scope validation is
 * exercised end-to-end.
 */
function createValidationHarness(): ApiKeysValidationHarness {
  const service = Object.create(
    ApiKeysService.prototype,
  ) as ApiKeysValidationHarness;
  service.create = vi
    .fn()
    .mockResolvedValue({ id: 'key-new' } as ApiKeyDocument);
  service.generateApiKey = vi.fn().mockReturnValue('gf_test_plain');
  service.hashApiKey = vi.fn().mockResolvedValue('hashed');
  service.computeFingerprint = vi.fn().mockReturnValue('fingerprint');
  Object.defineProperty(service, 'logger', { value: { error: vi.fn() } });
  Object.defineProperty(service, 'configService', {
    configurable: true,
    value: {
      get: vi.fn((key: string) =>
        key === 'GENFEEDAI_API_KEY' ? 'test-signing-secret' : undefined,
      ),
    },
  });
  return service;
}

type MockCacheInvalidationService = {
  invalidate: MockFn;
  invalidateByTags: MockFn;
};

const rotatePayload: CreateApiKeyDto & {
  organizationId: string;
  userId: string;
} = {
  category: ApiKeyCategory.GENFEEDAI,
  label: 'MCP',
  organizationId: 'org-1',
  scopes: ['videos:read'],
  userId: 'user-1',
};

function createHarness(): {
  cacheInvalidationService: MockCacheInvalidationService;
  service: ApiKeysServiceHarness;
} {
  const service = Object.create(
    ApiKeysService.prototype,
  ) as ApiKeysServiceHarness;
  const cacheInvalidationService = {
    invalidate: vi.fn().mockResolvedValue(undefined),
    invalidateByTags: vi.fn().mockResolvedValue(0),
  };

  service.createWithKey = vi.fn();
  service.revoke = vi.fn();
  Object.defineProperty(service, 'cacheInvalidationService', {
    value: cacheInvalidationService,
  });
  Object.defineProperty(service, 'logger', {
    value: { error: vi.fn() },
  });

  return { cacheInvalidationService, service };
}

describe('ApiKeysService', () => {
  describe('resolveActionOrigin', () => {
    const { service } = createHarness();
    Object.defineProperty(service, 'configService', {
      value: {
        get: vi.fn((key: string) =>
          key === 'GENFEEDAI_API_KEY' ? 'test-signing-secret' : undefined,
        ),
      },
    });

    it('accepts only signed server-issued CLI/UI labels and defaults to API', () => {
      const proof = createHmac('sha256', 'test-signing-secret')
        .update('cli:user-1:org-1:fingerprint')
        .digest('base64url');
      expect(
        service.resolveActionOrigin({
          metadata: {
            [API_KEY_ACTION_ORIGIN_METADATA_KEY]: ActionOrigin.CLI,
            [API_KEY_ACTION_ORIGIN_PROOF_METADATA_KEY]: proof,
          },
          keyFingerprint: 'fingerprint',
          organizationId: 'org-1',
          userId: 'user-1',
        }),
      ).toBe(ActionOrigin.CLI);
      const mcpProof = createHmac('sha256', 'test-signing-secret')
        .update('mcp:user-1:org-1:fingerprint')
        .digest('base64url');
      expect(
        service.resolveActionOrigin({
          metadata: {
            [API_KEY_ACTION_ORIGIN_METADATA_KEY]: ActionOrigin.MCP,
            [API_KEY_ACTION_ORIGIN_PROOF_METADATA_KEY]: mcpProof,
          },
          keyFingerprint: 'fingerprint',
          organizationId: 'org-1',
          userId: 'user-1',
        }),
      ).toBe(ActionOrigin.MCP);
      expect(
        service.resolveActionOrigin({
          keyFingerprint: 'fingerprint',
          metadata: {
            [API_KEY_ACTION_ORIGIN_METADATA_KEY]: ActionOrigin.CLI,
          },
          organizationId: 'org-1',
          userId: 'user-1',
        }),
      ).toBe(ActionOrigin.API);
      expect(
        service.resolveActionOrigin({
          keyFingerprint: 'fingerprint',
          metadata: null,
          organizationId: 'org-1',
          userId: 'user-1',
        }),
      ).toBe(ActionOrigin.API);
    });
  });

  describe('rotateWithKey', () => {
    it('creates a replacement and revokes the original key', async () => {
      const { cacheInvalidationService, service } = createHarness();
      const replacement = {
        apiKey: { id: 'key-2' } as ApiKeyDocument,
        plainKey: 'gf_test_rotated',
      };

      service.createWithKey.mockResolvedValue(replacement);
      service.revoke.mockResolvedValue({ id: 'key-1' } as ApiKeyDocument);

      await expect(service.rotateWithKey('key-1', rotatePayload)).resolves.toBe(
        replacement,
      );

      expect(service.createWithKey).toHaveBeenCalledWith(
        rotatePayload,
        undefined,
        undefined,
      );
      expect(service.revoke).toHaveBeenCalledWith('key-1');
      expect(cacheInvalidationService.invalidate).toHaveBeenCalledWith(
        'apiKeys:list:org-1',
        'apiKeys:single:key-1',
        'apiKeys:single:key-2',
      );
      expect(cacheInvalidationService.invalidateByTags).toHaveBeenCalledWith([
        'apiKeys',
      ]);
    });

    it('retires the original key inside the caller transaction and leaves caches to the caller', async () => {
      const { cacheInvalidationService, service } = createHarness();
      const replacement = {
        apiKey: { id: 'key-2' } as ApiKeyDocument,
        plainKey: 'gf_test_rotated',
      };
      const transaction = {
        apiKey: { updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
      };
      service.createWithKey.mockResolvedValue(replacement);

      await expect(
        service.rotateWithKey(
          'key-1',
          rotatePayload,
          undefined,
          transaction as never,
        ),
      ).resolves.toBe(replacement);

      expect(transaction.apiKey.updateMany).toHaveBeenCalledWith({
        data: { isRevoked: true, revokedAt: expect.any(Date) },
        where: { id: 'key-1', organizationId: rotatePayload.organizationId },
      });
      expect(service.revoke).not.toHaveBeenCalled();
      expect(cacheInvalidationService.invalidate).not.toHaveBeenCalled();
    });

    it('revokes the replacement key when revoking the original fails', async () => {
      const { cacheInvalidationService, service } = createHarness();
      const error = new Error('revoke failed');
      const replacement = {
        apiKey: { id: 'key-2' } as ApiKeyDocument,
        plainKey: 'gf_test_rotated',
      };

      service.createWithKey.mockResolvedValue(replacement);
      service.revoke
        .mockRejectedValueOnce(error)
        .mockResolvedValueOnce({ id: 'key-2' } as ApiKeyDocument);

      await expect(
        service.rotateWithKey('key-1', rotatePayload),
      ).rejects.toThrow(error);

      expect(service.revoke).toHaveBeenNthCalledWith(1, 'key-1');
      expect(service.revoke).toHaveBeenNthCalledWith(2, 'key-2');
      expect(cacheInvalidationService.invalidate).not.toHaveBeenCalled();
      expect(cacheInvalidationService.invalidateByTags).not.toHaveBeenCalled();
    });
  });

  describe('assertValidScopes', () => {
    const { service } = createHarness();

    it('rejects the wildcard scope', () => {
      expect(() => service.assertValidScopes(['*'])).toThrow(
        BadRequestException,
      );
    });

    it('rejects unknown scopes', () => {
      expect(() => service.assertValidScopes(['not-a-real-scope'])).toThrow(
        BadRequestException,
      );
      expect(() =>
        service.assertValidScopes(['videos:read', 'bogus:scope']),
      ).toThrow(/bogus:scope/);
    });

    it('accepts defined self-service scopes', () => {
      expect(() =>
        service.assertValidScopes(['videos:read', 'images:create']),
      ).not.toThrow();
    });

    it('accepts privileged managed scopes defined in the enum', () => {
      expect(() =>
        service.assertValidScopes([
          'credits:provision',
          'managed-inference:execute',
        ]),
      ).not.toThrow();
    });
  });

  describe('createWithKey scope validation', () => {
    it('rejects a wildcard scope before persisting', async () => {
      const service = createValidationHarness();

      await expect(
        service.createWithKey({
          category: ApiKeyCategory.GENFEEDAI,
          label: 'k',
          organizationId: 'org-1',
          scopes: ['*'],
          userId: 'user-1',
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(service.create).not.toHaveBeenCalled();
    });

    it('rejects an unknown scope before persisting', async () => {
      const service = createValidationHarness();

      await expect(
        service.createWithKey({
          category: ApiKeyCategory.GENFEEDAI,
          label: 'k',
          organizationId: 'org-1',
          scopes: ['videos:read', 'made-up:scope'],
          userId: 'user-1',
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(service.create).not.toHaveBeenCalled();
    });

    it('persists when every scope is valid', async () => {
      const service = createValidationHarness();

      await service.createWithKey({
        category: ApiKeyCategory.GENFEEDAI,
        label: 'k',
        organizationId: 'org-1',
        scopes: ['videos:read', 'images:create'],
        userId: 'user-1',
      });

      expect(service.create).toHaveBeenCalledTimes(1);
      expect(service.create).toHaveBeenCalledWith(
        expect.objectContaining({ scopes: ['videos:read', 'images:create'] }),
      );
    });

    describe('connector permissions', () => {
      const standardSession = {
        kind: 'mcp-oauth-session',
        mcpAccessMode: 'standard',
        resource: 'https://mcp.genfeed.ai/mcp',
      };

      function issue(
        service: ApiKeysValidationHarness,
        scopes: readonly string[],
        metadata: Record<string, unknown>,
        origin?: ActionOrigin.CLI | ActionOrigin.MCP | ActionOrigin.UI,
      ) {
        return service.createWithKey(
          {
            category: ApiKeyCategory.GENFEEDAI,
            label: 'k',
            metadata,
            organizationId: 'org-1',
            scopes: [...scopes],
            userId: 'user-1',
          },
          origin,
        );
      }

      it('stores every permission the standard endpoint offers', async () => {
        const service = createValidationHarness();
        const scopes = getMcpSupportedScopes('standard');
        expect(scopes).toEqual(expect.arrayContaining([...MCP_MODULE_SCOPES]));

        await issue(service, scopes, standardSession, ActionOrigin.MCP);

        expect(service.create).toHaveBeenCalledWith(
          expect.objectContaining({ scopes }),
        );
      });

      it.each([
        ['an untrusted caller', standardSession, undefined],
        ['the app', standardSession, ActionOrigin.UI],
        ['the CLI', standardSession, ActionOrigin.CLI],
        ['a plain key', {}, ActionOrigin.MCP],
        [
          'the Claude connector endpoint',
          {
            ...standardSession,
            mcpAccessMode: 'claude',
            resource: 'https://mcp.genfeed.ai/mcp/claude',
          },
          ActionOrigin.MCP,
        ],
        [
          'the admin endpoint',
          {
            ...standardSession,
            mcpAccessMode: 'admin',
            resource: 'https://mcp.genfeed.ai/mcp/admin',
          },
          ActionOrigin.MCP,
        ],
      ] as const)(
        'refuses module permissions for %s',
        async (_name, metadata, origin) => {
          for (const scope of MCP_MODULE_SCOPES) {
            const service = createValidationHarness();
            await expect(
              issue(service, ['videos:read', scope], metadata, origin),
            ).rejects.toThrow(scope);
            expect(service.create).not.toHaveBeenCalled();
          }
        },
      );

      it('still refuses an unknown scope on a standard session', async () => {
        const service = createValidationHarness();
        await expect(
          issue(
            service,
            ['workflows:read', 'made-up:scope'],
            standardSession,
            ActionOrigin.MCP,
          ),
        ).rejects.toThrow(/: made-up:scope$/);
        expect(service.create).not.toHaveBeenCalled();
      });
    });

    it('keeps the last 4 characters of the key it returns, never the key itself', async () => {
      const service = createValidationHarness();

      const { plainKey } = await service.createWithKey({
        category: ApiKeyCategory.GENFEEDAI,
        label: 'k',
        organizationId: 'org-1',
        scopes: ['videos:read'],
        userId: 'user-1',
      });

      expect(service.create).toHaveBeenCalledWith(
        expect.objectContaining({ keyLastFour: plainKey.slice(-4) }),
      );
      expect(service.create).not.toHaveBeenCalledWith(
        expect.objectContaining({ key: plainKey }),
      );
    });

    it('signs action origin only when requested by a trusted issuance path', async () => {
      const service = createValidationHarness();

      await service.createWithKey(
        {
          category: ApiKeyCategory.GENFEEDAI,
          label: 'CLI',
          metadata: {
            [API_KEY_ACTION_ORIGIN_METADATA_KEY]: ActionOrigin.MCP,
            [CONNECT_GENFEED_VERIFICATION_METADATA_KEY]: {
              lastVerifiedAt: '2099-01-01T00:00:00.000Z',
              transport: 'streamable-http',
            },
            kind: 'cli-session',
          },
          organizationId: 'org-1',
          scopes: ['videos:read'],
          userId: 'user-1',
        },
        ActionOrigin.CLI,
      );

      expect(service.create).toHaveBeenCalledWith(
        expect.objectContaining({
          metadata: {
            [API_KEY_ACTION_ORIGIN_METADATA_KEY]: ActionOrigin.CLI,
            [API_KEY_ACTION_ORIGIN_PROOF_METADATA_KEY]: createHmac(
              'sha256',
              'test-signing-secret',
            )
              .update('cli:user-1:org-1:fingerprint')
              .digest('base64url'),
            kind: 'cli-session',
          },
        }),
      );
    });

    it('keeps organization switching only on trusted issuance', async () => {
      const metadata = {
        [MCP_ACTIVE_ORGANIZATION_METADATA_KEY]: 'org-2',
        [MCP_CAN_SWITCH_ORGANIZATIONS_METADATA_KEY]: true,
        kind: 'mcp-oauth-session',
      };
      const payload = {
        category: ApiKeyCategory.GENFEEDAI,
        label: 'MCP',
        metadata,
        organizationId: 'org-1',
        scopes: ['videos:read'],
        userId: 'user-1',
      };

      const userMade = createValidationHarness();
      await userMade.createWithKey(payload);
      expect(userMade.create).toHaveBeenCalledWith(
        expect.objectContaining({ metadata: { kind: 'mcp-oauth-session' } }),
      );

      const issued = createValidationHarness();
      await issued.createWithKey(payload, ActionOrigin.MCP);
      expect(issued.create).toHaveBeenCalledWith(
        expect.objectContaining({
          metadata: expect.objectContaining(metadata),
        }),
      );
    });

    it('rejects trusted issuance when action-origin signing is unavailable', async () => {
      const service = createValidationHarness();
      Object.defineProperty(service, 'configService', {
        value: { get: vi.fn() },
      });

      await expect(
        service.createWithKey(
          {
            category: ApiKeyCategory.GENFEEDAI,
            label: 'CLI',
            organizationId: 'org-1',
            scopes: ['videos:read'],
            userId: 'user-1',
          },
          ActionOrigin.CLI,
        ),
      ).rejects.toBeInstanceOf(InternalServerErrorException);
      expect(service.create).not.toHaveBeenCalled();
    });
  });

  describe('hasScope', () => {
    const { service } = createHarness();

    it('matches an explicitly granted scope', () => {
      expect(
        service.hasScope(
          { scopes: ['videos:read'] } as ApiKeyDocument,
          'videos:read',
        ),
      ).toBe(true);
    });

    it('does not match a scope the key was not granted', () => {
      expect(
        service.hasScope(
          { scopes: ['videos:read'] } as ApiKeyDocument,
          'images:read',
        ),
      ).toBe(false);
    });

    it('does NOT honor a wildcard scope', () => {
      expect(
        service.hasScope({ scopes: ['*'] } as ApiKeyDocument, 'videos:read'),
      ).toBe(false);
    });
  });

  describe('findByKey revocation', () => {
    it('does not authenticate a cached Desktop credential after revocation', async () => {
      const { service } = createHarness();
      const revoked = {
        id: 'desktop',
        organizationId: 'org',
        userId: 'owner',
        metadata: { kind: 'desktop-session' },
      };
      Object.defineProperty(service, 'redisService', {
        value: {
          getPublisher: () => ({ get: async () => JSON.stringify(revoked) }),
        },
      });
      Object.defineProperty(service, 'delegate', {
        value: { findMany: async () => [] },
      });
      await expect(service.findByKey('gf_test_plain')).resolves.toBeNull();
    });

    it('only looks up keys that are not revoked', async () => {
      const service = Object.create(
        ApiKeysService.prototype,
      ) as ApiKeysService & {
        delegate: { findMany: MockFn; update: MockFn };
      };
      Object.defineProperty(service, 'delegate', {
        configurable: true,
        value: {
          findMany: vi.fn().mockResolvedValue([]),
          update: vi.fn(),
        },
      });
      service.computeFingerprint = ApiKeysService.prototype.computeFingerprint;
      service.verifyApiKey = vi.fn();

      const result = await service.findByKey('gf_test_plain');

      expect(result).toBeNull();
      expect(service.delegate.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ isRevoked: false }),
        }),
      );
      expect(service.verifyApiKey).not.toHaveBeenCalled();
    });

    it('never runs an unbounded legacy scan when fingerprint lookup finds no matching key', async () => {
      const findMany = vi.fn().mockResolvedValue([]);
      const verifyApiKey = vi.fn().mockResolvedValue(false);
      const service = Object.create(
        ApiKeysService.prototype,
      ) as ApiKeysService & { delegate: { findMany: MockFn } };
      Object.defineProperty(service, 'delegate', {
        configurable: true,
        value: { findMany },
      });
      service.computeFingerprint = ApiKeysService.prototype.computeFingerprint;
      service.verifyApiKey = verifyApiKey;

      const result = await service.findByKey('gf_live_completely_invalid_key');

      expect(result).toBeNull();
      expect(findMany).toHaveBeenCalledTimes(1);
      expect(findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            keyFingerprint: expect.any(String),
          }),
        }),
      );
      expect(verifyApiKey).not.toHaveBeenCalled();
    });

    it('caches verified keys in Redis keyed by sha256(plainKey) and evicts on revoke/patch/remove', async () => {
      const store = new Map<string, string>();
      const sets = new Map<string, Set<string>>();
      const redisClient = {
        get: vi.fn(async (key: string) => store.get(key) ?? null),
        pipeline: vi.fn(() => {
          const ops: Array<() => void> = [];
          const pipe = {
            expire: vi.fn(() => pipe),
            sadd: vi.fn((key: string, member: string) => {
              ops.push(() => {
                const members = sets.get(key) ?? new Set<string>();
                members.add(member);
                sets.set(key, members);
              });
              return pipe;
            }),
            setex: vi.fn((key: string, _ttl: number, value: string) => {
              ops.push(() => {
                store.set(key, value);
              });
              return pipe;
            }),
            exec: vi.fn(async () => {
              for (const op of ops) op();
              return [];
            }),
          };
          return pipe;
        }),
        smembers: vi.fn(async (key: string) => [...(sets.get(key) ?? [])]),
        unlink: vi.fn(async (...keys: string[]) => {
          for (const key of keys) {
            store.delete(key);
            sets.delete(key);
          }
          return keys.length;
        }),
      };

      const futureExpiry = new Date(Date.now() + 3_600_000);
      const activeKey = {
        createdAt: new Date(),
        expiresAt: futureExpiry,
        id: 'key-cached-1',
        isRevoked: false,
        key: '$2b$10$hashed',
        keyFingerprint: ApiKeysService.prototype.computeFingerprint(
          'gf_live_secret_1234',
        ),
        organizationId: 'org-1',
        scopes: ['videos:read'],
        updatedAt: new Date(),
        userId: 'user-1',
      } as unknown as ApiKeyDocument;

      let dbActive = true;
      const findMany = vi.fn(async () => (dbActive ? [activeKey] : []));
      const verifyApiKey = vi.fn(async () => true);

      const service = Object.create(
        ApiKeysService.prototype,
      ) as ApiKeysService & { delegate: { findMany: MockFn } };
      Object.defineProperty(service, 'delegate', {
        configurable: true,
        value: { findMany },
      });
      Object.defineProperty(service, 'redisService', {
        configurable: true,
        value: { getPublisher: () => redisClient },
      });
      service.computeFingerprint = ApiKeysService.prototype.computeFingerprint;
      service.verifyApiKey = verifyApiKey;

      // First lookup populates cache via DB + bcrypt.
      const first = await service.findByKey('gf_live_secret_1234');
      expect(first?.id).toBe('key-cached-1');
      expect(first?.expiresAt).toBeInstanceOf(Date);
      expect(verifyApiKey).toHaveBeenCalledTimes(1);

      // Second lookup hits Redis cache and skips DB + bcrypt, reviving Dates.
      const second = await service.findByKey('gf_live_secret_1234');
      expect(second?.id).toBe('key-cached-1');
      expect(second?.expiresAt).toBeInstanceOf(Date);
      expect(second?.expiresAt?.getTime()).toBe(futureExpiry.getTime());
      expect(findMany).toHaveBeenCalledTimes(1);
      expect(verifyApiKey).toHaveBeenCalledTimes(1);

      // Invalidation evicts the cached entry so a revoked key is rejected immediately.
      dbActive = false;
      await service.invalidateVerificationCache('key-cached-1');
      const afterRevoke = await service.findByKey('gf_live_secret_1234');
      expect(afterRevoke).toBeNull();
      expect(findMany).toHaveBeenCalledTimes(2);
    });
  });

  describe('updateLastUsed throttling', () => {
    it('throttles repeated writes within the window and flushes accumulated usage counts', async () => {
      const updates: Array<{ data: Record<string, unknown>; where: unknown }> =
        [];
      const store = new Map<string, string>();
      const redisClient = {
        getdel: vi.fn(async (key: string) => {
          const val = store.get(key) ?? null;
          store.delete(key);
          return val;
        }),
        pipeline: vi.fn(() => {
          const ops: Array<() => void> = [];
          const pipe = {
            expire: vi.fn(() => pipe),
            incr: vi.fn((key: string) => {
              ops.push(() => {
                const next = Number.parseInt(store.get(key) ?? '0', 10) + 1;
                store.set(key, String(next));
              });
              return pipe;
            }),
            exec: vi.fn(async () => {
              for (const op of ops) op();
              return [];
            }),
          };
          return pipe;
        }),
        set: vi.fn(async (key: string, value: string) => {
          if (store.has(key)) return null;
          store.set(key, value);
          return 'OK';
        }),
      };

      const service = Object.create(ApiKeysService.prototype) as ApiKeysService;
      Object.defineProperty(service, 'delegate', {
        configurable: true,
        value: {
          update: vi.fn(async (args) => {
            updates.push(args);
            return {};
          }),
        },
      });
      Object.defineProperty(service, 'redisService', {
        configurable: true,
        value: { getPublisher: () => redisClient },
      });

      // First call acquires gate and writes immediately (increment: 1).
      await service.updateLastUsed('key-1', '10.0.0.1');
      // Next two calls inside window are throttled and accumulate pending count.
      await service.updateLastUsed('key-1', '10.0.0.1');
      await service.updateLastUsed('key-1', '10.0.0.1');

      expect(updates).toHaveLength(1);
      expect(updates[0].data.usageCount).toEqual({ increment: 1 });

      // Simulate gate expiry: next call flushes itself + 2 accumulated hits = 3.
      store.delete('apikey:last-used:gate:key-1');
      await service.updateLastUsed('key-1', '10.0.0.2');

      expect(updates).toHaveLength(2);
      expect(updates[1].data.usageCount).toEqual({ increment: 3 });
      expect(updates[1].data.lastUsedIp).toBe('10.0.0.2');
    });
  });

  describe('expired keys', () => {
    function serviceWith(findMany: MockFn) {
      const service = Object.create(
        ApiKeysService.prototype,
      ) as ApiKeysService & { delegate: { findMany: MockFn } };
      Object.defineProperty(service, 'delegate', {
        configurable: true,
        value: { findMany },
      });
      return service;
    }

    // Emulates the database filter on the one field that matters here.
    function expiredKeyDelegate() {
      const expired = {
        expiresAt: new Date(Date.now() - 1000),
        id: 'key-1',
        isRevoked: false,
      };
      return vi.fn(
        async ({
          where,
        }: {
          where: { OR?: Array<{ expiresAt?: unknown }> };
        }) => (where.OR ? [] : [expired]),
      );
    }

    it('findByKey (request authentication) filters out expired keys', async () => {
      const findMany = vi.fn().mockResolvedValue([]);
      const service = serviceWith(findMany);
      service.computeFingerprint = ApiKeysService.prototype.computeFingerprint;

      await expect(service.findByKey('gf_test_plain')).resolves.toBeNull();
      for (const [query] of findMany.mock.calls) {
        expect(query.where.OR).toEqual([
          { expiresAt: null },
          { expiresAt: { gt: expect.any(Date) } },
        ]);
      }
    });

    it('findActiveById still rejects an expired key', async () => {
      const service = serviceWith(expiredKeyDelegate());

      await expect(service.findActiveById('key-1')).resolves.toBeNull();
    });

    it('findUnrevokedById returns an expired key', async () => {
      const service = serviceWith(expiredKeyDelegate());

      await expect(service.findUnrevokedById('key-1')).resolves.toMatchObject({
        id: 'key-1',
      });
    });

    it('findUnrevokedById excludes revoked keys', async () => {
      const findMany = vi.fn().mockResolvedValue([]);
      const service = serviceWith(findMany);

      await expect(service.findUnrevokedById('key-1')).resolves.toBeNull();
      expect(findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'key-1', isRevoked: false },
        }),
      );
    });
  });

  describe('findActiveById', () => {
    it('returns null when the row is revoked or expired', async () => {
      const service = Object.create(
        ApiKeysService.prototype,
      ) as ApiKeysService & {
        delegate: { findMany: MockFn };
      };
      Object.defineProperty(service, 'delegate', {
        configurable: true,
        value: {
          findMany: vi.fn().mockResolvedValue([]),
        },
      });

      await expect(service.findActiveById('key-1')).resolves.toBeNull();
      expect(service.delegate.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          take: 1,
          where: expect.objectContaining({
            id: 'key-1',
            isRevoked: false,
          }),
        }),
      );
    });

    it('returns the live row when it is still active', async () => {
      const live = { id: 'key-1', isRevoked: false, scopes: ['videos:read'] };
      const service = Object.create(
        ApiKeysService.prototype,
      ) as ApiKeysService & {
        delegate: { findMany: MockFn };
      };
      Object.defineProperty(service, 'delegate', {
        configurable: true,
        value: {
          findMany: vi.fn().mockResolvedValue([live]),
        },
      });

      await expect(service.findActiveById('key-1')).resolves.toEqual(live);
    });
  });

  describe('resolveValidDefaultBrandId / assertValidDefaultBrandId (#5219)', () => {
    function createBrandHarness(): {
      prisma: { brand: { findFirst: MockFn } };
      service: ApiKeysService;
    } {
      const service = Object.create(ApiKeysService.prototype) as ApiKeysService;
      const prisma = { brand: { findFirst: vi.fn() } };
      Object.defineProperty(service, 'prisma', {
        configurable: true,
        value: prisma,
      });
      return { prisma, service };
    }

    it('returns undefined without querying when defaultBrandId is absent', async () => {
      const { prisma, service } = createBrandHarness();

      await expect(
        service.resolveValidDefaultBrandId('org-1', undefined),
      ).resolves.toBeUndefined();
      await expect(
        service.resolveValidDefaultBrandId('org-1', null),
      ).resolves.toBeUndefined();
      expect(prisma.brand.findFirst).not.toHaveBeenCalled();
    });

    it('accepts a brand that belongs to the organization and is not deleted', async () => {
      const { prisma, service } = createBrandHarness();
      prisma.brand.findFirst.mockResolvedValue({ id: 'brand-1' });

      await expect(
        service.resolveValidDefaultBrandId('org-1', 'brand-1'),
      ).resolves.toBe('brand-1');
      expect(prisma.brand.findFirst).toHaveBeenCalledWith({
        select: { id: true },
        where: { id: 'brand-1', isDeleted: false, organizationId: 'org-1' },
      });
    });

    it('rejects a brand belonging to a different organization', async () => {
      const { prisma, service } = createBrandHarness();
      // Scoped query itself finds nothing for the wrong org — no separate
      // cross-org check needed, the where clause is the guard.
      prisma.brand.findFirst.mockResolvedValue(null);

      await expect(
        service.resolveValidDefaultBrandId('org-1', 'brand-owned-by-org-2'),
      ).resolves.toBeUndefined();
      expect(prisma.brand.findFirst).toHaveBeenCalledWith({
        select: { id: true },
        where: {
          id: 'brand-owned-by-org-2',
          isDeleted: false,
          organizationId: 'org-1',
        },
      });
    });

    it('rejects a soft-deleted brand', async () => {
      const { prisma, service } = createBrandHarness();
      prisma.brand.findFirst.mockResolvedValue(null);

      await expect(
        service.resolveValidDefaultBrandId('org-1', 'brand-deleted'),
      ).resolves.toBeUndefined();
    });

    it('assertValidDefaultBrandId is a no-op when defaultBrandId is absent', async () => {
      const { prisma, service } = createBrandHarness();

      await expect(
        service.assertValidDefaultBrandId('org-1', undefined),
      ).resolves.toBeUndefined();
      expect(prisma.brand.findFirst).not.toHaveBeenCalled();
    });

    it('assertValidDefaultBrandId passes for a valid brand', async () => {
      const { prisma, service } = createBrandHarness();
      prisma.brand.findFirst.mockResolvedValue({ id: 'brand-1' });

      await expect(
        service.assertValidDefaultBrandId('org-1', 'brand-1'),
      ).resolves.toBeUndefined();
    });

    it('assertValidDefaultBrandId accepts a default brand inside the key brand limit (#9130)', async () => {
      const { prisma, service } = createBrandHarness();
      prisma.brand.findFirst.mockResolvedValue({ id: 'brand-1' });

      await expect(
        service.assertValidDefaultBrandId('org-1', 'brand-1', [
          'brand-1',
          'brand-2',
        ]),
      ).resolves.toBeUndefined();
    });

    it('assertValidDefaultBrandId refuses a default brand outside the key brand limit (#9130)', async () => {
      const { prisma, service } = createBrandHarness();
      prisma.brand.findFirst.mockResolvedValue({ id: 'brand-1' });

      await expect(
        service.assertValidDefaultBrandId('org-1', 'brand-1', ['brand-2']),
      ).rejects.toThrow('defaultBrandId must be one of the allowedBrandIds.');
    });

    it('assertValidDefaultBrandId throws BadRequestException for an org mismatch or deleted brand', async () => {
      const { prisma, service } = createBrandHarness();
      prisma.brand.findFirst.mockResolvedValue(null);

      await expect(
        service.assertValidDefaultBrandId('org-1', 'brand-owned-by-org-2'),
      ).rejects.toBeInstanceOf(BadRequestException);
    });
  });

  describe('resolveAnyBrandId (#5219 general request-scoping fallback)', () => {
    it("returns the organization's oldest non-deleted brand", async () => {
      const service = Object.create(ApiKeysService.prototype) as ApiKeysService;
      const prisma = {
        brand: { findFirst: vi.fn().mockResolvedValue({ id: 'brand-oldest' }) },
      };
      Object.defineProperty(service, 'prisma', {
        configurable: true,
        value: prisma,
      });

      await expect(service.resolveAnyBrandId('org-1')).resolves.toBe(
        'brand-oldest',
      );
      expect(prisma.brand.findFirst).toHaveBeenCalledWith({
        orderBy: { createdAt: 'asc' },
        select: { id: true },
        where: { isDeleted: false, organizationId: 'org-1' },
      });
    });

    it('returns undefined when the organization has no non-deleted brand', async () => {
      const service = Object.create(ApiKeysService.prototype) as ApiKeysService;
      const prisma = { brand: { findFirst: vi.fn().mockResolvedValue(null) } };
      Object.defineProperty(service, 'prisma', {
        configurable: true,
        value: prisma,
      });

      await expect(service.resolveAnyBrandId('org-1')).resolves.toBeUndefined();
    });
  });
});

describe('MCP OAuth policy metadata', () => {
  it('keeps missing-mode legacy keys standard, binds Claude resource and fails closed on corrupt policy', () => {
    const { service } = createHarness();
    const key = (metadata: Record<string, unknown>) =>
      ({ metadata }) as Parameters<ApiKeysService['readMcpAccessMode']>[0];
    expect(
      service.readMcpAccessMode(
        key({
          kind: 'mcp-oauth-session',
          resource: 'https://mcp.genfeed.ai/mcp',
        }),
      ),
    ).toBe('standard');
    expect(
      service.readMcpAccessMode(
        key({
          kind: 'mcp-oauth-session',
          resource: 'https://mcp.genfeed.ai/mcp/claude',
        }),
      ),
    ).toBe('claude');
    expect(
      service.readMcpAccessMode(
        key({
          kind: 'mcp-oauth-session',
          resource: 'https://mcp.genfeed.ai/mcp',
          mcpAccessMode: 'other',
        }),
      ),
    ).toBe('claude');
    expect(service.readMcpAccessMode(key({ kind: 'mcp-oauth-session' }))).toBe(
      'claude',
    );
  });
  it('requires real MCP proof for restricted sessions even outside cloud', () => {
    const { service } = createHarness();
    Object.defineProperty(service, 'configService', {
      value: { get: vi.fn().mockReturnValue('test-mcp-secret') },
    });
    expect(service.hasTrustedMcpOriginProof(undefined, true)).toBe(false);
    expect(service.hasTrustedMcpOriginProof('wrong-proof', true)).toBe(false);
  });
});

describe('MCP organization switching', () => {
  const sessionKey = (metadata: Record<string, unknown> = {}) =>
    ({
      id: 'key-1',
      metadata: {
        kind: 'mcp-oauth-session',
        [MCP_CAN_SWITCH_ORGANIZATIONS_METADATA_KEY]: true,
        ...metadata,
      },
      organizationId: 'org-1',
      userId: 'user-1',
    }) as unknown as ApiKeyDocument;

  function createSwitchHarness(isMember = true) {
    const service = Object.create(ApiKeysService.prototype) as ApiKeysService;
    const prisma = {
      organization: {
        findFirst: vi.fn().mockResolvedValue(isMember ? { id: 'org-2' } : null),
      },
    };
    const delegate = { update: vi.fn().mockResolvedValue({}) };
    Object.defineProperty(service, 'prisma', { value: prisma });
    Object.defineProperty(service, 'delegate', { value: delegate });
    return { delegate, prisma, service };
  }

  it('allows switching only for an OAuth session the user opted in', () => {
    const { service } = createSwitchHarness();
    expect(service.canSwitchOrganizations(sessionKey())).toBe(true);
    expect(
      service.canSwitchOrganizations(
        sessionKey({ [MCP_CAN_SWITCH_ORGANIZATIONS_METADATA_KEY]: false }),
      ),
    ).toBe(false);
    expect(
      service.canSwitchOrganizations({
        metadata: { [MCP_CAN_SWITCH_ORGANIZATIONS_METADATA_KEY]: true },
      } as unknown as ApiKeyDocument),
    ).toBe(false);
  });

  describe('resolveEffectiveOrganizationId', () => {
    it('uses the key organization without a lookup when nothing was switched', async () => {
      const { prisma, service } = createSwitchHarness();

      await expect(
        service.resolveEffectiveOrganizationId(sessionKey()),
      ).resolves.toBe('org-1');
      expect(prisma.organization.findFirst).not.toHaveBeenCalled();
    });

    it('ignores a recorded organization on a session that cannot switch', async () => {
      const { prisma, service } = createSwitchHarness();

      await expect(
        service.resolveEffectiveOrganizationId(
          sessionKey({
            [MCP_ACTIVE_ORGANIZATION_METADATA_KEY]: 'org-2',
            [MCP_CAN_SWITCH_ORGANIZATIONS_METADATA_KEY]: false,
          }),
        ),
      ).resolves.toBe('org-1');
      expect(prisma.organization.findFirst).not.toHaveBeenCalled();
    });

    it('moves to the recorded organization while the membership is live', async () => {
      const { prisma, service } = createSwitchHarness();

      await expect(
        service.resolveEffectiveOrganizationId(
          sessionKey({ [MCP_ACTIVE_ORGANIZATION_METADATA_KEY]: 'org-2' }),
        ),
      ).resolves.toBe('org-2');
      expect(prisma.organization.findFirst).toHaveBeenCalledWith({
        select: { id: true },
        where: {
          id: 'org-2',
          isDeleted: false,
          members: {
            some: { isActive: true, isDeleted: false, userId: 'user-1' },
          },
        },
      });
    });

    it('acts in the organization a call names while the membership is live, leaving the key alone', async () => {
      const { delegate, service } = createSwitchHarness();

      await expect(
        service.resolveEffectiveOrganizationId(sessionKey(), 'org-2'),
      ).resolves.toBe('org-2');
      expect(delegate.update).not.toHaveBeenCalled();
    });

    it('refuses a named organization the user is not an active member of', async () => {
      const { service } = createSwitchHarness(false);

      await expect(
        service.resolveEffectiveOrganizationId(sessionKey(), 'org-9'),
      ).rejects.toThrow(/not an active member/);
    });

    it('refuses a named organization on a connection limited to one organization', async () => {
      const { prisma, service } = createSwitchHarness();

      await expect(
        service.resolveEffectiveOrganizationId(
          sessionKey({ [MCP_CAN_SWITCH_ORGANIZATIONS_METADATA_KEY]: false }),
          'org-2',
        ),
      ).rejects.toThrow(/limited to one organization/);
      expect(prisma.organization.findFirst).not.toHaveBeenCalled();
    });

    it('falls back to the key organization once the membership is gone', async () => {
      const { service } = createSwitchHarness(false);

      await expect(
        service.resolveEffectiveOrganizationId(
          sessionKey({ [MCP_ACTIVE_ORGANIZATION_METADATA_KEY]: 'org-2' }),
        ),
      ).resolves.toBe('org-1');
    });
  });
});
