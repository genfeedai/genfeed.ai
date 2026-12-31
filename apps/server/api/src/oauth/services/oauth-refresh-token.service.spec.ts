import 'reflect-metadata';

import { hashToken } from '@api/auth/shared/pkce.util';
import type { ApiKeysService } from '@api/collections/api-keys/services/api-keys.service';
import {
  MCP_ACTIVE_ORGANIZATION_METADATA_KEY,
  MCP_CAN_SWITCH_ORGANIZATIONS_METADATA_KEY,
} from '@genfeedai/contracts/constants';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { OAuthRevokeTokenDto } from '../dto/revoke-token.dto';
import {
  type OAuthRefreshTokenGrant,
  OAuthTokenExchangeDto,
} from '../dto/token-exchange.dto';
import type {
  OAuthClientRecord,
  OAuthClientService,
} from './oauth-client.service';
import {
  MCP_OAUTH_REFRESH_GRACE_MS,
  OAuthRefreshTokenService,
} from './oauth-refresh-token.service';

const clientId = 'oauth_client_123';
const otherClientId = 'oauth_client_456';
const resource = 'https://mcp.genfeed.ai/mcp';
const grantedScopes = ['videos:read', 'images:read'];

type RefreshTokenRow = {
  apiKeyId: string;
  clientId: string;
  compromisedAt: Date | null;
  consumedAt: Date | null;
  expiresAt: Date;
  id: string;
  organizationId: string;
  replacedById: string | null;
  resource: string;
  revokedAt: Date | null;
  scopes: string[];
  tokenHash: string;
  userId: string;
};

type ApiKeyRow = {
  defaultBrandId?: string | null;
  expiresAt: Date | null;
  id: string;
  isRevoked: boolean;
  metadata: Record<string, unknown>;
  organizationId: string;
  rateLimit: number | null;
  scopes: string[];
  userId: string;
};

function matches(row: Record<string, unknown>, where: Record<string, unknown>) {
  return Object.entries(where).every(([key, value]) => row[key] === value);
}

/**
 * Interleaving hooks for the concurrency cases. They live on the harness
 * rather than on a `vi.spyOn` of the Prisma client, because spying the real
 * method forces the mock to satisfy Prisma's branded `PrismaPromise` return
 * type, which a plain async function does not.
 */
type PersistenceHooks = {
  /** Short-circuits `updateMany`; returning a count skips the default write. */
  onUpdateMany?: (
    data: Record<string, unknown>,
    where: Record<string, unknown>,
  ) => { count: number } | undefined;
  /** Runs after a default `updateMany` write, to model a concurrent writer. */
  afterUpdateMany?: (data: Record<string, unknown>) => void;
  /** Fails the next refresh-token insert once. */
  failNextCreate?: Error;
};

function buildHarness() {
  const refreshTokens = new Map<string, RefreshTokenRow>();
  const apiKeys = new Map<string, ApiKeyRow>();
  const hooks: PersistenceHooks = {};
  /** `userId:organizationId` pairs of the active memberships. */
  const activeMemberships = new Set(['user-1:org-1']);
  let keySequence = 0;
  let refreshSequence = 0;

  function seedApiKey(overrides: Partial<ApiKeyRow> = {}): ApiKeyRow {
    keySequence += 1;
    const row: ApiKeyRow = {
      expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
      id: `key-${keySequence}`,
      isRevoked: false,
      metadata: {
        clientName: 'Claude Code',
        kind: 'mcp-oauth-session',
        resource,
      },
      organizationId: 'org-1',
      rateLimit: 120,
      scopes: [...grantedScopes],
      userId: 'user-1',
      ...overrides,
    };
    apiKeys.set(row.id, row);
    return row;
  }

  function seedRefreshToken(
    plain: string,
    overrides: Partial<RefreshTokenRow> = {},
  ): RefreshTokenRow {
    refreshSequence += 1;
    const row: RefreshTokenRow = {
      apiKeyId: 'key-1',
      clientId,
      compromisedAt: null,
      consumedAt: null,
      expiresAt: new Date(Date.now() + 90 * 24 * 60 * 60 * 1000),
      id: `refresh-${refreshSequence}`,
      organizationId: 'org-1',
      replacedById: null,
      resource,
      revokedAt: null,
      scopes: [...grantedScopes],
      tokenHash: hashToken(plain),
      userId: 'user-1',
      ...overrides,
    };
    refreshTokens.set(row.tokenHash, row);
    return row;
  }

  const apiKeysService = {
    invalidateRotationCaches: vi.fn().mockResolvedValue(undefined),
    findActiveById: vi.fn(async (id: string) => {
      const row = apiKeys.get(id);
      if (!row || row.isRevoked) return null;
      if (row.expiresAt && row.expiresAt <= new Date()) return null;
      return row;
    }),
    findUnrevokedById: vi.fn(async (id: string) => {
      const row = apiKeys.get(id);
      return row && !row.isRevoked ? row : null;
    }),
    findByKey: vi.fn(async (plainKey: string) => {
      const match = plainKey.match(/^gf_test_(key-\d+)$/);
      const row = match ? apiKeys.get(match[1]) : undefined;
      return row && !row.isRevoked ? row : null;
    }),
    isActiveMember: vi.fn(async (userId: string, organizationId: string) =>
      activeMemberships.has(`${userId}:${organizationId}`),
    ),
    isMcpOAuthSession: vi.fn(
      (row: ApiKeyRow) => row.metadata.kind === 'mcp-oauth-session',
    ),
    resolveEffectiveOrganizationId: vi.fn(async (row: ApiKeyRow) => {
      const active = row.metadata[MCP_ACTIVE_ORGANIZATION_METADATA_KEY];
      return row.metadata.kind === 'mcp-oauth-session' &&
        row.metadata[MCP_CAN_SWITCH_ORGANIZATIONS_METADATA_KEY] === true &&
        typeof active === 'string' &&
        activeMemberships.has(`${row.userId}:${active}`)
        ? active
        : row.organizationId;
    }),
    revoke: vi.fn(async (id: string) => {
      const row = apiKeys.get(id);
      if (row) row.isRevoked = true;
      return row ?? null;
    }),
    rotateWithKey: vi.fn(
      async (
        keyId: string,
        dto: {
          metadata?: ApiKeyRow['metadata'];
          organizationId: string;
          rateLimit?: number;
          scopes: string[];
          userId: string;
        },
      ) => {
        const replacement = seedApiKey({
          ...(dto.metadata ? { metadata: dto.metadata } : {}),
          organizationId: dto.organizationId,
          rateLimit: dto.rateLimit ?? null,
          scopes: dto.scopes,
          userId: dto.userId,
        });
        const previous = apiKeys.get(keyId);
        if (previous) previous.isRevoked = true;
        return {
          apiKey: replacement,
          plainKey: `gf_test_${replacement.id}`,
        };
      },
    ),
  } as unknown as ApiKeysService;

  const client: OAuthClientRecord = {
    clientId,
    clientName: 'Claude',
    createdAt: new Date(),
    grantTypes: ['authorization_code', 'refresh_token'],
    redirectUris: ['https://claude.ai/oauth/callback'],
    responseTypes: ['code'],
    tokenEndpointAuthMethod: 'none',
  };
  const clientService = {
    requireClient: vi.fn().mockResolvedValue(client),
  } as unknown as OAuthClientService;
  const logger = createMockLogger();

  // A transaction that commits what its callback wrote, or restores every row
  // to its state at the start when the callback throws.
  async function runTransaction<R>(
    run: (transaction: typeof prisma) => Promise<R>,
  ): Promise<R> {
    const snapshot = <Row extends { id: string }>(rows: Map<string, Row>) =>
      new Map(Array.from(rows, ([key, row]) => [key, { ...row }]));
    const restore = <Row extends { id: string }>(
      rows: Map<string, Row>,
      saved: Map<string, Row>,
    ) => {
      for (const key of Array.from(rows.keys())) {
        const before = saved.get(key);
        if (before) Object.assign(rows.get(key) as Row, before);
        else rows.delete(key);
      }
    };
    const savedTokens = snapshot(refreshTokens);
    const savedKeys = snapshot(apiKeys);
    try {
      return await run(prisma);
    } catch (error) {
      restore(refreshTokens, savedTokens);
      restore(apiKeys, savedKeys);
      throw error;
    }
  }

  const prisma = asPrismaService({
    $transaction: vi.fn(runTransaction),
    apiKey: {
      findMany: vi.fn(
        async ({
          where: { metadata, ...columns },
        }: {
          where: Record<string, unknown> & {
            metadata: { equals: string; path: [string] };
          };
        }) =>
          Array.from(apiKeys.values()).filter(
            (row) =>
              matches(row, columns) &&
              row.metadata[metadata.path[0]] === metadata.equals,
          ),
      ),
    },
    mcpOAuthRefreshToken: {
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        if (hooks.failNextCreate) {
          const failure = hooks.failNextCreate;
          hooks.failNextCreate = undefined;
          throw failure;
        }
        refreshSequence += 1;
        const row = {
          compromisedAt: null,
          consumedAt: null,
          replacedById: null,
          revokedAt: null,
          ...data,
          id: `refresh-${refreshSequence}`,
        } as RefreshTokenRow;
        refreshTokens.set(row.tokenHash, row);
        return row;
      }),
      findFirst: vi.fn(
        async ({ where }: { where: Record<string, unknown> }) =>
          Array.from(refreshTokens.values()).find((row) =>
            matches(row, where),
          ) ?? null,
      ),
      findUnique: vi.fn(
        async ({ where }: { where: { tokenHash: string } }) =>
          refreshTokens.get(where.tokenHash) ?? null,
      ),
      updateMany: vi.fn(
        async ({
          data,
          where,
        }: {
          data: Record<string, unknown>;
          where: Record<string, unknown>;
        }) => {
          const override = hooks.onUpdateMany?.(data, where);
          if (override) {
            return override;
          }
          const rows = Array.from(refreshTokens.values()).filter((row) =>
            matches(row, where),
          );
          for (const row of rows) Object.assign(row, data);
          hooks.afterUpdateMany?.(data);
          return { count: rows.length };
        },
      ),
    },
  });

  return {
    activeMemberships,
    apiKeys,
    apiKeysService,
    clientService,
    hooks,
    logger,
    prisma,
    refreshTokens,
    seedApiKey,
    seedRefreshToken,
    service: new OAuthRefreshTokenService(
      apiKeysService,
      clientService,
      logger,
      prisma,
    ),
  };
}

function refreshGrant(
  refreshToken: string,
  overrides: Partial<Pick<OAuthRefreshTokenGrant, 'resource' | 'scope'>> = {},
): OAuthRefreshTokenGrant {
  return {
    client_id: clientId,
    grant_type: 'refresh_token',
    refresh_token: refreshToken,
    ...overrides,
  };
}

const invalidGrant = {
  response: expect.objectContaining({ error: 'invalid_grant' }),
};

describe('OAuthRefreshTokenService', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('issues a refresh token bound to the access key, tenant, resource and scopes', async () => {
    const { refreshTokens, service } = buildHarness();

    const issued = await service.issue({
      apiKeyId: 'key-1',
      clientId,
      organizationId: 'org-1',
      resource,
      scopes: grantedScopes,
      userId: 'user-1',
    });

    expect(issued.refreshToken.length).toBeGreaterThanOrEqual(32);
    const stored = refreshTokens.get(hashToken(issued.refreshToken));
    expect(stored).toMatchObject({
      apiKeyId: 'key-1',
      clientId,
      id: issued.id,
      organizationId: 'org-1',
      resource,
      scopes: grantedScopes,
      userId: 'user-1',
    });
    expect(stored?.expiresAt.getTime()).toBeGreaterThan(
      Date.now() + 89 * 24 * 60 * 60 * 1000,
    );
    expect(stored?.tokenHash).not.toBe(issued.refreshToken);
  });

  it('rotates the access key and refresh token without a consent interaction', async () => {
    const { apiKeys, apiKeysService, seedApiKey, seedRefreshToken, service } =
      buildHarness();
    const original = seedApiKey();
    const row = seedRefreshToken('refresh-plain-token-original', {
      apiKeyId: original.id,
    });

    const token = await service.refresh(
      refreshGrant('refresh-plain-token-original'),
    );

    expect(token).toMatchObject({
      access_token: 'gf_test_key-2',
      scope: grantedScopes.join(' '),
      token_type: 'Bearer',
    });
    expect(token.expires_in).toBeGreaterThan(0);
    expect(token.refresh_token).not.toBe('refresh-plain-token-original');
    expect(apiKeysService.rotateWithKey).toHaveBeenCalledWith(
      original.id,
      expect.objectContaining({
        metadata: {
          clientName: 'Claude Code',
          // A legacy key without lineage anchors the grant to its own id.
          grantId: original.id,
          kind: 'mcp-oauth-session',
          mcpAccessMode: 'standard',
          resource,
        },
        organizationId: 'org-1',
        scopes: grantedScopes,
        userId: 'user-1',
      }),
      'mcp',
      expect.anything(),
    );
    expect(apiKeys.get(original.id)?.isRevoked).toBe(true);
    expect(row.consumedAt).toBeInstanceOf(Date);
    expect(row.replacedById).toBe('refresh-2');

    const renewed = await service.refresh(refreshGrant(token.refresh_token));
    expect(renewed.access_token).toBe('gf_test_key-3');
    expect(apiKeys.get('key-2')?.isRevoked).toBe(true);
    // The grant lineage survives every later rotation.
    expect(apiKeysService.rotateWithKey).toHaveBeenLastCalledWith(
      'key-2',
      expect.objectContaining({
        metadata: expect.objectContaining({ grantId: original.id }),
      }),
      'mcp',
      expect.anything(),
    );
  });

  it('keeps the organization switching choice and the active organization across rotation', async () => {
    const { apiKeysService, seedApiKey, seedRefreshToken, service } =
      buildHarness();
    const original = seedApiKey({
      metadata: {
        activeOrganizationId: 'org-2',
        canSwitchOrganizations: true,
        clientName: 'Claude Code',
        grantId: 'grant-1',
        kind: 'mcp-oauth-session',
        resource,
      },
    });
    seedRefreshToken('refresh-plain-token-original', {
      apiKeyId: original.id,
    });

    await service.refresh(refreshGrant('refresh-plain-token-original'));

    expect(apiKeysService.rotateWithKey).toHaveBeenCalledWith(
      original.id,
      expect.objectContaining({
        metadata: expect.objectContaining({
          activeOrganizationId: 'org-2',
          canSwitchOrganizations: true,
        }),
        organizationId: 'org-1',
      }),
      'mcp',
      expect.anything(),
    );
  });

  it('keeps the consented default brand across rotation', async () => {
    const { apiKeysService, seedApiKey, seedRefreshToken, service } =
      buildHarness();
    const original = seedApiKey({ defaultBrandId: 'brand-1' });
    seedRefreshToken('refresh-plain-token-original', {
      apiKeyId: original.id,
    });

    await service.refresh(refreshGrant('refresh-plain-token-original'));

    expect(apiKeysService.rotateWithKey).toHaveBeenCalledWith(
      original.id,
      expect.objectContaining({ defaultBrandId: 'brand-1' }),
      'mcp',
      expect.anything(),
    );
  });

  it.each([
    [
      'a connection limited to one brand',
      { allowedBrandIds: ['brand-1'] },
      ['brand-1'],
    ],
    ['a connection reaching every brand', {}, undefined],
  ])(
    'keeps the brand limit of %s across rotation',
    async (_label, brandMetadata, expected) => {
      const { apiKeysService, seedApiKey, seedRefreshToken, service } =
        buildHarness();
      const original = seedApiKey({
        defaultBrandId: 'brand-1',
        metadata: {
          ...brandMetadata,
          grantId: 'grant-1',
          kind: 'mcp-oauth-session',
          resource,
        },
      });
      seedRefreshToken('refresh-plain-token-original', {
        apiKeyId: original.id,
      });

      await service.refresh(refreshGrant('refresh-plain-token-original'));

      const [[, keyInput]] = vi.mocked(apiKeysService.rotateWithKey).mock.calls;
      expect(keyInput.allowedBrandIds).toEqual(expected);
    },
  );

  it('rejects an expired refresh token without issuing a token', async () => {
    const { apiKeysService, seedApiKey, seedRefreshToken, service } =
      buildHarness();
    seedApiKey();
    seedRefreshToken('refresh-plain-token-expired', {
      expiresAt: new Date(Date.now() - 1000),
    });

    await expect(
      service.refresh(refreshGrant('refresh-plain-token-expired')),
    ).rejects.toMatchObject(invalidGrant);
    expect(apiKeysService.rotateWithKey).not.toHaveBeenCalled();
  });

  it('refreshes after the linked access key has expired', async () => {
    const { apiKeys, seedApiKey, seedRefreshToken, service } = buildHarness();
    const expired = seedApiKey({
      expiresAt: new Date(Date.now() - 24 * 60 * 60 * 1000),
    });
    seedRefreshToken('refresh-plain-token-after-expiry', {
      apiKeyId: expired.id,
    });

    const response = await service.refresh(
      refreshGrant('refresh-plain-token-after-expiry'),
    );

    expect(response.access_token).not.toBe(`gf_test_${expired.id}`);
    expect(response.access_token).toMatch(/^gf_test_key-\d+$/);
    expect(response.refresh_token).not.toBe('refresh-plain-token-after-expiry');
    expect(response.expires_in).toBeGreaterThan(29 * 24 * 60 * 60);
    expect(apiKeys.get(expired.id)?.isRevoked).toBe(true);
  });

  it('rejects a refresh when the linked access key is revoked', async () => {
    const { apiKeysService, seedApiKey, seedRefreshToken, service } =
      buildHarness();
    const revoked = seedApiKey({
      expiresAt: new Date(Date.now() - 1000),
      isRevoked: true,
    });
    seedRefreshToken('refresh-plain-token-key-revoked', {
      apiKeyId: revoked.id,
    });

    await expect(
      service.refresh(refreshGrant('refresh-plain-token-key-revoked')),
    ).rejects.toMatchObject(invalidGrant);
    expect(apiKeysService.rotateWithKey).not.toHaveBeenCalled();
  });

  it('rejects a revoked refresh token', async () => {
    const { apiKeysService, seedApiKey, seedRefreshToken, service } =
      buildHarness();
    seedApiKey();
    seedRefreshToken('refresh-plain-token-revoked', {
      revokedAt: new Date(),
    });

    await expect(
      service.refresh(refreshGrant('refresh-plain-token-revoked')),
    ).rejects.toMatchObject(invalidGrant);
    expect(apiKeysService.rotateWithKey).not.toHaveBeenCalled();
  });

  it('rejects a replayed refresh token and revokes the replacement chain', async () => {
    const {
      apiKeys,
      apiKeysService,
      logger,
      seedApiKey,
      seedRefreshToken,
      service,
    } = buildHarness();
    const original = seedApiKey();
    const first = seedRefreshToken('refresh-plain-token-first', {
      apiKeyId: original.id,
    });

    const rotated = await service.refresh(
      refreshGrant('refresh-plain-token-first'),
    );
    const replacementKeyId = 'key-2';
    expect(apiKeys.get(replacementKeyId)?.isRevoked).toBe(false);
    // Past the grace window a second presentation is reuse, not a retry.
    first.consumedAt = new Date(Date.now() - MCP_OAUTH_REFRESH_GRACE_MS - 1);

    await expect(
      service.refresh(refreshGrant('refresh-plain-token-first')),
    ).rejects.toMatchObject(invalidGrant);
    expect(apiKeys.get(replacementKeyId)?.isRevoked).toBe(true);
    expect(logger.warn).toHaveBeenCalledWith(
      'MCP OAuth refresh token reuse detected',
      expect.not.objectContaining({ tokenHash: expect.anything() }),
    );

    await expect(
      service.refresh(refreshGrant(rotated.refresh_token)),
    ).rejects.toMatchObject(invalidGrant);
    expect(apiKeysService.rotateWithKey).toHaveBeenCalledTimes(1);
  });

  it('burns the family when two requests redeem the same token concurrently', async () => {
    const {
      apiKeys,
      hooks,
      logger,
      refreshTokens,
      seedApiKey,
      seedRefreshToken,
      service,
    } = buildHarness();
    const original = seedApiKey();
    const row = seedRefreshToken('refresh-plain-token-race', {
      apiKeyId: original.id,
    });

    // The winner already consumed the row and linked its replacement; this
    // request read the row beforehand, so only the guarded claim reveals the
    // race. Losing it must burn the family, not merely fail this request.
    const replacementKey = seedApiKey();
    const replacementRow = seedRefreshToken('refresh-plain-token-winner', {
      apiKeyId: replacementKey.id,
    });
    let hasClaimed = false;
    hooks.onUpdateMany = (data) => {
      if (hasClaimed || !('consumedAt' in data)) {
        return undefined;
      }
      hasClaimed = true;
      row.consumedAt = new Date();
      row.replacedById = replacementRow.id;
      return { count: 0 };
    };

    await expect(
      service.refresh(refreshGrant('refresh-plain-token-race')),
    ).rejects.toMatchObject(invalidGrant);

    expect(refreshTokens.get(row.tokenHash)?.compromisedAt).toBeInstanceOf(
      Date,
    );
    expect(apiKeys.get(original.id)?.isRevoked).toBe(true);
    expect(apiKeys.get(replacementKey.id)?.isRevoked).toBe(true);
    expect(
      refreshTokens.get(replacementRow.tokenHash)?.revokedAt,
    ).toBeInstanceOf(Date);
    expect(logger.warn).toHaveBeenCalledWith(
      'MCP OAuth refresh token reuse detected',
      expect.not.objectContaining({ tokenHash: expect.anything() }),
    );
  });

  it('revokes what it issued when the family is compromised mid-rotation', async () => {
    const {
      apiKeys,
      hooks,
      refreshTokens,
      seedApiKey,
      seedRefreshToken,
      service,
    } = buildHarness();
    const original = seedApiKey();
    const row = seedRefreshToken('refresh-plain-token-midflight', {
      apiKeyId: original.id,
    });

    // A concurrent loser marks the family compromised after this request
    // linked its replacement but before it re-reads the row.
    hooks.afterUpdateMany = (data) => {
      if ('replacedById' in data) {
        row.compromisedAt = new Date();
      }
    };

    await expect(
      service.refresh(refreshGrant('refresh-plain-token-midflight')),
    ).rejects.toMatchObject(invalidGrant);

    const replacement = Array.from(refreshTokens.values()).find(
      (candidate) => candidate.id === row.replacedById,
    );
    expect(replacement?.revokedAt).toBeInstanceOf(Date);
    expect(apiKeys.get(original.id)?.isRevoked).toBe(true);
    expect(apiKeys.get('key-2')?.isRevoked).toBe(true);
  });

  it('rolls the whole rotation back when the replacement token cannot be stored, so a retry succeeds', async () => {
    const {
      apiKeys,
      hooks,
      refreshTokens,
      seedApiKey,
      seedRefreshToken,
      service,
    } = buildHarness();
    const original = seedApiKey();
    const row = seedRefreshToken('refresh-plain-token-storage', {
      apiKeyId: original.id,
    });

    hooks.failNextCreate = new Error('persistence unavailable');

    await expect(
      service.refresh(refreshGrant('refresh-plain-token-storage')),
    ).rejects.toThrow('persistence unavailable');

    // Nothing was committed: the old key is live, the new one never existed
    // and the token is not consumed, so it is not mistaken for reuse.
    expect(apiKeys.get(original.id)?.isRevoked).toBe(false);
    expect(apiKeys.has('key-2')).toBe(false);
    expect(row.consumedAt).toBeNull();
    expect(refreshTokens.size).toBe(1);

    const retried = await service.refresh(
      refreshGrant('refresh-plain-token-storage'),
    );
    expect(retried.access_token).toBe('gf_test_key-3');
    expect(apiKeys.get(original.id)?.isRevoked).toBe(true);
    expect(row.compromisedAt).toBeNull();
  });

  it('answers a retry within the grace window with a pair rotated from the live successor', async () => {
    const { apiKeys, refreshTokens, seedApiKey, seedRefreshToken, service } =
      buildHarness();
    const original = seedApiKey();
    const first = seedRefreshToken('refresh-plain-token-lost', {
      apiKeyId: original.id,
    });

    // The first response never reached the client.
    const lost = await service.refresh(
      refreshGrant('refresh-plain-token-lost'),
    );
    const retried = await service.refresh(
      refreshGrant('refresh-plain-token-lost'),
    );

    expect(retried.access_token).toBe('gf_test_key-3');
    expect(retried.refresh_token).not.toBe(lost.refresh_token);
    expect(first.compromisedAt).toBeNull();
    // The pair the client never saw is retired; only the newest is live.
    expect(apiKeys.get('key-2')?.isRevoked).toBe(true);
    expect(apiKeys.get('key-3')?.isRevoked).toBe(false);
    expect(
      refreshTokens.get(hashToken(lost.refresh_token))?.consumedAt,
    ).toBeInstanceOf(Date);
    await expect(
      service.refresh(refreshGrant(retried.refresh_token)),
    ).resolves.toMatchObject({ access_token: 'gf_test_key-4' });
  });

  it('treats a third presentation inside the grace window as reuse', async () => {
    const { apiKeys, seedApiKey, seedRefreshToken, service } = buildHarness();
    const original = seedApiKey();
    const first = seedRefreshToken('refresh-plain-token-thrice', {
      apiKeyId: original.id,
    });

    await service.refresh(refreshGrant('refresh-plain-token-thrice'));
    await service.refresh(refreshGrant('refresh-plain-token-thrice'));

    // The successor was consumed by the retry, so nothing live is left to
    // answer a third presentation with.
    await expect(
      service.refresh(refreshGrant('refresh-plain-token-thrice')),
    ).rejects.toMatchObject(invalidGrant);
    expect(first.compromisedAt).toBeInstanceOf(Date);
    expect(apiKeys.get('key-3')?.isRevoked).toBe(true);
  });

  it('treats a retry as reuse when the successor was revoked', async () => {
    const {
      apiKeysService,
      refreshTokens,
      seedApiKey,
      seedRefreshToken,
      service,
    } = buildHarness();
    const original = seedApiKey();
    const first = seedRefreshToken('refresh-plain-token-revoked', {
      apiKeyId: original.id,
    });

    const issued = await service.refresh(
      refreshGrant('refresh-plain-token-revoked'),
    );
    const successor = refreshTokens.get(hashToken(issued.refresh_token));
    if (successor) successor.revokedAt = new Date();

    await expect(
      service.refresh(refreshGrant('refresh-plain-token-revoked')),
    ).rejects.toMatchObject(invalidGrant);
    expect(first.compromisedAt).toBeInstanceOf(Date);
    expect(apiKeysService.rotateWithKey).toHaveBeenCalledTimes(1);
  });

  it('rejects a refresh token presented by a different client', async () => {
    const { apiKeysService, seedApiKey, seedRefreshToken, service } =
      buildHarness();
    seedApiKey();
    seedRefreshToken('refresh-plain-token-client', { clientId: otherClientId });

    await expect(
      service.refresh(refreshGrant('refresh-plain-token-client')),
    ).rejects.toMatchObject(invalidGrant);
    expect(apiKeysService.rotateWithKey).not.toHaveBeenCalled();
  });

  it('rejects a refresh token whose access key was revoked from settings', async () => {
    const { apiKeysService, seedApiKey, seedRefreshToken, service } =
      buildHarness();
    const key = seedApiKey({ isRevoked: true });
    seedRefreshToken('refresh-plain-token-settings', { apiKeyId: key.id });

    await expect(
      service.refresh(refreshGrant('refresh-plain-token-settings')),
    ).rejects.toMatchObject(invalidGrant);
    expect(apiKeysService.rotateWithKey).not.toHaveBeenCalled();
  });

  it('denies a refresh token whose access key belongs to another tenant', async () => {
    const { apiKeysService, seedApiKey, seedRefreshToken, service } =
      buildHarness();
    const foreignKey = seedApiKey({ organizationId: 'org-2' });
    seedRefreshToken('refresh-plain-token-tenant', {
      apiKeyId: foreignKey.id,
      organizationId: 'org-1',
    });
    const otherUserKey = seedApiKey({ userId: 'user-2' });
    seedRefreshToken('refresh-plain-token-user', {
      apiKeyId: otherUserKey.id,
    });

    await expect(
      service.refresh(refreshGrant('refresh-plain-token-tenant')),
    ).rejects.toMatchObject(invalidGrant);
    await expect(
      service.refresh(refreshGrant('refresh-plain-token-user')),
    ).rejects.toMatchObject(invalidGrant);
    expect(apiKeysService.rotateWithKey).not.toHaveBeenCalled();
  });

  it('refuses to refresh once the owner is no longer a member, and keeps the token unspent', async () => {
    const harness = buildHarness();
    const { activeMemberships, refreshTokens, service } = harness;
    harness.seedApiKey();
    harness.seedRefreshToken('plain-token');
    activeMemberships.clear();

    await expect(
      service.refresh(refreshGrant('plain-token')),
    ).rejects.toMatchObject(invalidGrant);

    expect(refreshTokens.size).toBe(1);
    expect(refreshTokens.get(hashToken('plain-token'))?.consumedAt).toBeNull();
  });

  it('refreshes a switched session whose owner is a member only of the active organization', async () => {
    const harness = buildHarness();
    const { activeMemberships, service } = harness;
    harness.seedApiKey({
      metadata: {
        [MCP_ACTIVE_ORGANIZATION_METADATA_KEY]: 'org-2',
        [MCP_CAN_SWITCH_ORGANIZATIONS_METADATA_KEY]: true,
        kind: 'mcp-oauth-session',
        resource,
      },
    });
    harness.seedRefreshToken('plain-token');
    activeMemberships.clear();
    activeMemberships.add('user-1:org-2');

    await expect(
      service.refresh(refreshGrant('plain-token')),
    ).resolves.toMatchObject({ token_type: 'Bearer' });
  });

  it('refuses a single-organization session whose owner is a member only elsewhere', async () => {
    const harness = buildHarness();
    const { activeMemberships, service } = harness;
    harness.seedApiKey({
      metadata: {
        [MCP_ACTIVE_ORGANIZATION_METADATA_KEY]: 'org-2',
        kind: 'mcp-oauth-session',
        resource,
      },
    });
    harness.seedRefreshToken('plain-token');
    activeMemberships.clear();
    activeMemberships.add('user-1:org-2');

    await expect(
      service.refresh(refreshGrant('plain-token')),
    ).rejects.toMatchObject(invalidGrant);
  });

  it('narrows scopes on request and rejects widening', async () => {
    const { apiKeysService, seedApiKey, seedRefreshToken, service } =
      buildHarness();
    seedApiKey();
    seedRefreshToken('refresh-plain-token-widen');
    seedRefreshToken('refresh-plain-token-narrow');

    await expect(
      service.refresh(
        refreshGrant('refresh-plain-token-widen', {
          scope: 'videos:read admin',
        }),
      ),
    ).rejects.toMatchObject({
      response: expect.objectContaining({ error: 'invalid_scope' }),
    });
    expect(apiKeysService.rotateWithKey).not.toHaveBeenCalled();

    const token = await service.refresh(
      refreshGrant('refresh-plain-token-narrow', { scope: 'videos:read' }),
    );
    expect(token.scope).toBe('videos:read');
    expect(apiKeysService.rotateWithKey).toHaveBeenCalledWith(
      'key-1',
      expect.objectContaining({ scopes: ['videos:read'] }),
      'mcp',
      expect.anything(),
    );
  });

  it('accepts the bound resource sent with a ?profile= routing query', async () => {
    const { seedApiKey, seedRefreshToken, service } = buildHarness();
    seedApiKey();
    seedRefreshToken('refresh-plain-token-profile');

    await expect(
      service.refresh(
        refreshGrant('refresh-plain-token-profile', {
          resource: `${resource}?profile=full`,
        }),
      ),
    ).resolves.toMatchObject({ token_type: 'Bearer' });
  });

  it('rejects a resource that differs from the bound resource', async () => {
    const { seedApiKey, seedRefreshToken, service } = buildHarness();
    seedApiKey();
    seedRefreshToken('refresh-plain-token-resource');

    await expect(
      service.refresh(
        refreshGrant('refresh-plain-token-resource', {
          resource: 'https://attacker.example/mcp',
        }),
      ),
    ).rejects.toMatchObject({
      response: expect.objectContaining({ error: 'invalid_target' }),
    });
  });

  it('lets refresh and revoke use the persisted client when its metadata host is down', async () => {
    const { clientService, service } = buildHarness();
    vi.mocked(clientService.requireClient).mockClear();

    await service.revoke({ client_id: clientId, token: 'unknown-token-value' });
    await expect(
      service.refresh(refreshGrant('unknown-token-value')),
    ).rejects.toMatchObject(invalidGrant);

    expect(vi.mocked(clientService.requireClient).mock.calls).toEqual([
      [clientId, undefined, { allowPersistedFallback: true }],
      [clientId, undefined, { allowPersistedFallback: true }],
    ]);
  });

  it('revokes a refresh token and its access key, and is idempotent for unknown tokens', async () => {
    const { apiKeys, apiKeysService, seedApiKey, seedRefreshToken, service } =
      buildHarness();
    const key = seedApiKey();
    const row = seedRefreshToken('refresh-plain-token-revoke', {
      apiKeyId: key.id,
    });

    await expect(
      service.revoke({ client_id: clientId, token: 'unknown-token-value-xyz' }),
    ).resolves.toBeUndefined();

    await service.revoke({
      client_id: clientId,
      token: 'refresh-plain-token-revoke',
    });
    expect(row.revokedAt).toBeInstanceOf(Date);
    expect(apiKeys.get(key.id)?.isRevoked).toBe(true);

    await expect(
      service.revoke({
        client_id: clientId,
        token: 'refresh-plain-token-revoke',
      }),
    ).resolves.toBeUndefined();
    expect(apiKeysService.revoke).toHaveBeenCalledTimes(1);

    await expect(
      service.refresh(refreshGrant('refresh-plain-token-revoke')),
    ).rejects.toMatchObject(invalidGrant);
  });

  it('ignores a revocation from a client that does not own the token', async () => {
    const { apiKeys, seedApiKey, seedRefreshToken, service } = buildHarness();
    const key = seedApiKey();
    const row = seedRefreshToken('refresh-plain-token-foreign', {
      apiKeyId: key.id,
    });

    await service.revoke({
      client_id: otherClientId,
      token: 'refresh-plain-token-foreign',
    });

    expect(row.revokedAt).toBeNull();
    expect(apiKeys.get(key.id)?.isRevoked).toBe(false);
  });

  it('revokes by access token when the hint names one', async () => {
    const { apiKeys, seedApiKey, seedRefreshToken, service } = buildHarness();
    const key = seedApiKey();
    const row = seedRefreshToken('refresh-plain-token-access', {
      apiKeyId: key.id,
    });

    await service.revoke({
      client_id: clientId,
      token: `gf_test_${key.id}`,
      token_type_hint: 'access_token',
    });

    expect(apiKeys.get(key.id)?.isRevoked).toBe(true);
    expect(row.revokedAt).toBeInstanceOf(Date);
  });
});

describe('OAuthTokenExchangeDto', () => {
  it('requires only the refresh token for a refresh_token grant', async () => {
    const errors = await validate(
      plainToInstance(OAuthTokenExchangeDto, {
        client_id: clientId,
        grant_type: 'refresh_token',
        refresh_token: 'refresh-plain-token-valid',
      }),
    );

    expect(errors).toHaveLength(0);
  });

  it('rejects a refresh_token grant without a refresh token', async () => {
    const errors = await validate(
      plainToInstance(OAuthTokenExchangeDto, {
        client_id: clientId,
        grant_type: 'refresh_token',
      }),
    );

    expect(errors.map((error) => error.property)).toEqual(['refresh_token']);
  });

  it('still requires the PKCE fields for an authorization_code grant', async () => {
    const errors = await validate(
      plainToInstance(OAuthTokenExchangeDto, {
        client_id: clientId,
        grant_type: 'authorization_code',
      }),
    );

    expect(errors.map((error) => error.property).sort()).toEqual([
      'code',
      'code_verifier',
      'redirect_uri',
      'resource',
    ]);
  });

  it('lets an unknown grant type through so the controller answers unsupported_grant_type', async () => {
    const errors = await validate(
      plainToInstance(OAuthTokenExchangeDto, {
        client_id: clientId,
        grant_type: 'client_credentials',
      }),
    );

    expect(errors).toHaveLength(0);
  });

  it('rejects a missing grant type', async () => {
    const errors = await validate(
      plainToInstance(OAuthTokenExchangeDto, {
        client_id: clientId,
      }),
    );

    expect(errors.map((error) => error.property)).toContain('grant_type');
  });
});

describe('OAuthRevokeTokenDto', () => {
  it('accepts a token with an optional hint', async () => {
    expect(
      await validate(
        plainToInstance(OAuthRevokeTokenDto, {
          client_id: clientId,
          token: 'refresh-plain-token-valid',
          token_type_hint: 'refresh_token',
        }),
      ),
    ).toHaveLength(0);
  });

  it('rejects an unknown hint and a missing client', async () => {
    const errors = await validate(
      plainToInstance(OAuthRevokeTokenDto, {
        token: 'refresh-plain-token-valid',
        token_type_hint: 'id_token',
      }),
    );

    expect(errors.map((error) => error.property).sort()).toEqual([
      'client_id',
      'token_type_hint',
    ]);
  });
});

describe('Claude refresh restriction', () => {
  it.each(['https://mcp.genfeed.ai/mcp/claude', resource])(
    'rejects an unsupported-only grant on %s without consuming or revoking it',
    async (grantResource) => {
      const { apiKeysService, seedApiKey, seedRefreshToken, service } =
        buildHarness();
      const key = seedApiKey({
        metadata: {
          kind: 'mcp-oauth-session',
          mcpAccessMode: 'claude',
          resource: grantResource,
        },
        scopes: ['images:create'],
      });
      const row = seedRefreshToken('refresh-unsupported-claude', {
        apiKeyId: key.id,
        resource: grantResource,
        scopes: ['images:create'],
      });

      await expect(
        service.refresh(refreshGrant('refresh-unsupported-claude')),
      ).rejects.toMatchObject({
        response: expect.objectContaining({ error: 'invalid_scope' }),
      });
      expect(row.consumedAt).toBeNull();
      expect(row.revokedAt).toBeNull();
      expect(key.isRevoked).toBe(false);
      expect(apiKeysService.rotateWithKey).not.toHaveBeenCalled();
    },
  );

  it.each(['https://mcp.genfeed.ai/mcp/claude', resource])(
    'never widens restricted credentials bound to %s',
    async (boundResource) => {
      const { service, seedApiKey, seedRefreshToken, apiKeysService } =
        buildHarness();
      const key = seedApiKey({
        metadata: {
          kind: 'mcp-oauth-session',
          resource: boundResource,
          mcpAccessMode: 'claude',
        },
        scopes: ['posts:draft', 'images:create'],
      });
      seedRefreshToken('restricted-refresh', {
        apiKeyId: key.id,
        resource: boundResource,
        scopes: ['posts:draft', 'images:create'],
      });
      const token = await service.refresh(
        refreshGrant('restricted-refresh', { resource: boundResource }),
      );
      expect(token.scope).toBe('posts:draft');
      expect(apiKeysService.rotateWithKey).toHaveBeenCalledWith(
        key.id,
        expect.objectContaining({
          scopes: ['posts:draft'],
          metadata: expect.objectContaining({
            mcpAccessMode: 'claude',
            resource: boundResource,
          }),
        }),
        'mcp',
        expect.anything(),
      );
    },
  );
});

describe('Admin scope on refresh', () => {
  const adminResource = 'https://mcp.genfeed.ai/mcp/admin';
  const scopesWithAdmin = ['posts:draft', 'admin'];

  async function refreshWith(boundResource: string, mcpAccessMode?: string) {
    const { apiKeysService, seedApiKey, seedRefreshToken, service } =
      buildHarness();
    const key = seedApiKey({
      metadata: {
        kind: 'mcp-oauth-session',
        ...(mcpAccessMode ? { mcpAccessMode } : {}),
        resource: boundResource,
      },
      scopes: scopesWithAdmin,
    });
    seedRefreshToken('admin-refresh', {
      apiKeyId: key.id,
      resource: boundResource,
      scopes: scopesWithAdmin,
    });
    const token = await service.refresh(
      refreshGrant('admin-refresh', { resource: boundResource }),
    );
    return { apiKeysService, key, token };
  }

  it('drops admin from a session consented on /mcp before the scope moved', async () => {
    const { apiKeysService, key, token } = await refreshWith(resource);
    expect(token.scope).toBe('posts:draft');
    expect(apiKeysService.rotateWithKey).toHaveBeenCalledWith(
      key.id,
      expect.objectContaining({ scopes: ['posts:draft'] }),
      'mcp',
      expect.anything(),
    );
  });

  it('keeps admin on a session consented on the admin endpoint', async () => {
    const { apiKeysService, key, token } = await refreshWith(
      adminResource,
      'admin',
    );
    expect(token.scope).toBe('posts:draft admin');
    expect(apiKeysService.rotateWithKey).toHaveBeenCalledWith(
      key.id,
      expect.objectContaining({
        metadata: expect.objectContaining({
          mcpAccessMode: 'admin',
          resource: adminResource,
        }),
        scopes: ['posts:draft', 'admin'],
      }),
      'mcp',
      expect.anything(),
    );
  });

  it('refuses a refresh that asks for admin on /mcp', async () => {
    const { seedApiKey, seedRefreshToken, service } = buildHarness();
    const key = seedApiKey({
      metadata: { kind: 'mcp-oauth-session', resource },
      scopes: scopesWithAdmin,
    });
    seedRefreshToken('admin-only-refresh', {
      apiKeyId: key.id,
      scopes: scopesWithAdmin,
    });
    await expect(
      service.refresh(refreshGrant('admin-only-refresh', { scope: 'admin' })),
    ).rejects.toMatchObject({
      response: expect.objectContaining({ error: 'invalid_scope' }),
    });
  });
});

describe('Settings scopes on refresh', () => {
  const settingsScopes = [
    'posts:draft',
    'organization-settings:write',
    'brand-settings:write',
  ];

  async function refreshOn(boundResource: string, mcpAccessMode?: string) {
    const { seedApiKey, seedRefreshToken, service } = buildHarness();
    const key = seedApiKey({
      metadata: {
        kind: 'mcp-oauth-session',
        ...(mcpAccessMode ? { mcpAccessMode } : {}),
        resource: boundResource,
      },
      scopes: settingsScopes,
    });
    seedRefreshToken('settings-refresh', {
      apiKeyId: key.id,
      resource: boundResource,
      scopes: settingsScopes,
    });
    return service.refresh(
      refreshGrant('settings-refresh', { resource: boundResource }),
    );
  }

  it('keeps what a standard connection consented to', async () => {
    const token = await refreshOn(resource);
    expect(token.scope).toBe(settingsScopes.join(' '));
  });

  it('drops them from the Claude connector and the admin endpoint', async () => {
    expect((await refreshOn(`${resource}/claude`)).scope).toBe('posts:draft');
    expect((await refreshOn(`${resource}/admin`, 'admin')).scope).toBe(
      'posts:draft',
    );
  });
});

describe('OAuthRefreshTokenService revokeGrant', () => {
  it('ends the rotated session of the grant and leaves other sessions alone', async () => {
    const harness = buildHarness();
    harness.seedApiKey({ metadata: { grantId: 'grant-1', resource } });
    harness.seedRefreshToken('first');
    const other = harness.seedApiKey({
      metadata: { grantId: 'grant-2', resource },
    });
    harness.seedRefreshToken('other', { apiKeyId: other.id });
    const rotated = await harness.service.refresh(refreshGrant('first'));

    await harness.service.revokeGrant({
      clientId,
      grantId: 'grant-1',
      organizationId: 'org-1',
      userId: 'user-1',
    });

    expect(
      Array.from(harness.apiKeys.values())
        .filter((key) => !key.isRevoked)
        .map((key) => key.id),
    ).toEqual([other.id]);
    await expect(
      harness.service.refresh(refreshGrant(rotated.refresh_token)),
    ).rejects.toThrow();
    await expect(
      harness.service.refresh(refreshGrant('other')),
    ).resolves.toMatchObject({ token_type: 'Bearer' });
  });
});
