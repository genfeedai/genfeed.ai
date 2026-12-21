import { ApiKeysService } from '@api/collections/api-keys/services/api-keys.service';
import { SuperAdminGuard } from '@api/common/guards/super-admin.guard';
import { IpWhitelistGuard } from '@api/endpoints/admin/guards/ip-whitelist.guard';
import { MCP_OPERATOR_ACCESS_KEY } from '@api/endpoints/admin/guards/mcp-operator-access.decorator';
import { AdminOperatorKeysController } from '@api/endpoints/admin/operator-keys/operator-keys.controller';
import { AdminOperatorKeysService } from '@api/endpoints/admin/operator-keys/operator-keys.service';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { describe, expect, it } from 'vitest';

interface StoredKey {
  allowedIps: string[];
  createdAt: Date;
  expiresAt: Date | null;
  id: string;
  isRevoked: boolean;
  key: string;
  keyLastFour: string | null;
  label: string;
  lastUsedAt: Date | null;
  lastUsedIp: string | null;
  metadata: Record<string, unknown> | null;
  organizationId: string;
  revokedAt: Date | null;
  scopes: string[];
  userId: string;
}

interface KeyWhere {
  id?: string;
  isRevoked?: boolean;
  metadata?: { equals: string; path: string[] };
  organizationId?: string;
  userId?: string;
}

const OPERATOR = { context: { organizationId: 'org-1', userId: 'operator-1' } };
const OTHER_OPERATOR = {
  context: { organizationId: 'org-1', userId: 'operator-2' },
};
const OTHER_ORGANIZATION = {
  context: { organizationId: 'org-2', userId: 'operator-1' },
};
const NOT_AN_OPERATOR = {
  context: { organizationId: 'org-1', userId: 'staff-without-role' },
};
const NOT_AN_ORG_ADMIN = {
  context: { organizationId: 'org-3', userId: 'operator-1' },
};

const PLATFORM_OPERATORS = new Set(['operator-1', 'operator-2']);
/** `organizationId:userId` pairs that own or administer the organization. */
const ORGANIZATION_ADMINS = new Set([
  'org-1:operator-1',
  'org-1:operator-2',
  'org-2:operator-1',
]);

function matches(row: StoredKey, where: KeyWhere): boolean {
  return (
    (where.id === undefined || row.id === where.id) &&
    (where.isRevoked === undefined || row.isRevoked === where.isRevoked) &&
    (where.organizationId === undefined ||
      row.organizationId === where.organizationId) &&
    (where.userId === undefined || row.userId === where.userId) &&
    (where.metadata === undefined ||
      row.metadata?.[where.metadata.path[0]] === where.metadata.equals)
  );
}

function createFakeDatabase() {
  const keys: StoredKey[] = [];
  const prisma = {
    apiKey: {
      create: async ({
        data,
      }: {
        data: Partial<Omit<StoredKey, 'expiresAt'>> & { expiresAt?: string };
      }) => {
        const stored = {
          allowedIps: [],
          createdAt: new Date(),
          isRevoked: false,
          keyLastFour: null,
          lastUsedAt: null,
          lastUsedIp: null,
          metadata: null,
          revokedAt: null,
          ...data,
          // Prisma hands a Date back for the ISO string the service writes.
          expiresAt: data.expiresAt ? new Date(data.expiresAt) : null,
          id: `key-${keys.length + 1}`,
        } as StoredKey;
        keys.push(stored);
        return stored;
      },
      findFirst: async ({ where }: { where: KeyWhere }) =>
        keys.find((row) => matches(row, where)) ?? null,
      findMany: async ({ where }: { where: KeyWhere }) =>
        keys.filter((row) => matches(row, where)).reverse(),
      updateMany: async ({
        data,
        where,
      }: {
        data: Partial<StoredKey>;
        where: KeyWhere;
      }) => {
        const rows = keys.filter((row) => matches(row, where));
        for (const row of rows) Object.assign(row, data);
        return { count: rows.length };
      },
    },
    member: {
      findMany: async ({
        where,
      }: {
        where: { organizationId: string; userId: string };
      }) =>
        ORGANIZATION_ADMINS.has(`${where.organizationId}:${where.userId}`)
          ? [{ role: { key: 'owner' } }]
          : [{ role: { key: 'creator' } }],
    },
    user: {
      findFirst: async ({ where }: { where: { id: string } }) =>
        PLATFORM_OPERATORS.has(where.id) ? { id: where.id } : null,
    },
  };
  return { keys, prisma };
}

function createController() {
  const database = createFakeDatabase();
  const logger = { debug: () => undefined, error: () => undefined };
  const apiKeysService = new ApiKeysService(
    database.prisma as never,
    logger as never,
    { isProduction: false } as never,
    {} as never,
    {} as never,
    {} as never,
  );
  const service = new AdminOperatorKeysService(
    database.prisma as never,
    apiKeysService,
  );
  return { ...database, controller: new AdminOperatorKeysController(service) };
}

describe('admin operator keys', () => {
  it('is reachable only from an allowlisted superadmin session, never by an operator key', () => {
    expect(
      Reflect.getMetadata(GUARDS_METADATA, AdminOperatorKeysController),
    ).toEqual([IpWhitelistGuard, SuperAdminGuard]);
    for (const handler of [
      AdminOperatorKeysController.prototype.mint,
      AdminOperatorKeysController.prototype.list,
      AdminOperatorKeysController.prototype.revoke,
    ]) {
      expect(
        Reflect.getMetadata(MCP_OPERATOR_ACCESS_KEY, handler),
      ).toBeUndefined();
    }
  });

  it('mints a read-only key bound to the caller, shown once and stored hashed', async () => {
    const { controller, keys } = createController();

    const { data } = await controller.mint(OPERATOR as never, {
      allowedIps: ['203.0.113.7'],
      expiresInDays: 30,
      label: 'Grok operator',
    });

    expect(data).toMatchObject({
      access: 'read',
      allowedIps: ['203.0.113.7'],
      isRevoked: false,
      label: 'Grok operator',
      organizationId: 'org-1',
    });
    expect(data.key.startsWith('gf_')).toBe(true);
    expect(keys).toHaveLength(1);
    expect(keys[0].key).not.toBe(data.key);
    expect(keys[0]).toMatchObject({
      organizationId: 'org-1',
      scopes: ['admin'],
      userId: 'operator-1',
    });
    expect(keys[0].metadata).toEqual({
      kind: 'operator',
      mintedByUserId: 'operator-1',
      operatorAccess: 'read',
    });
  });

  it('expires a key in 90 days unless asked otherwise', async () => {
    const { controller } = createController();

    const { data } = await controller.mint(OPERATOR as never, { label: 'Bot' });

    const days = (Date.parse(data.expiresAt ?? '') - Date.now()) / 86_400_000;
    expect(Math.round(days)).toBe(90);
  });

  it.each([
    ['no label', {}],
    ['a blank label', { label: '   ' }],
    ['an expiry over a year', { expiresInDays: 366, label: 'Bot' }],
    ['a malformed IP', { allowedIps: ['not-an-ip'], label: 'Bot' }],
    ['an empty IP list', { allowedIps: [], label: 'Bot' }],
    ['a scope field', { label: 'Bot', scopes: ['admin'] }],
    ['write access', { label: 'Bot', operatorAccess: 'write' }],
  ])('refuses %s', async (_case, body) => {
    const { controller, keys } = createController();

    await expect(controller.mint(OPERATOR as never, body)).rejects.toThrow(
      'A label is required',
    );
    expect(keys).toHaveLength(0);
  });

  it('refuses a caller who is no longer a platform operator', async () => {
    const { controller, keys } = createController();

    await expect(
      controller.mint(NOT_AN_OPERATOR as never, { label: 'Bot' }),
    ).rejects.toThrow('platform superadmins');
    expect(keys).toHaveLength(0);
  });

  it('refuses an organization the caller does not own or administer', async () => {
    const { controller, keys } = createController();

    await expect(
      controller.mint(NOT_AN_ORG_ADMIN as never, { label: 'Bot' }),
    ).rejects.toThrow('own or administer');
    expect(keys).toHaveLength(0);
  });

  it("lists only the caller's operator keys in the current organization", async () => {
    const { controller } = createController();
    await controller.mint(OPERATOR as never, { label: 'Mine' });
    await controller.mint(OTHER_OPERATOR as never, { label: 'Theirs' });
    await controller.mint(OTHER_ORGANIZATION as never, { label: 'Elsewhere' });

    const { data } = await controller.list(OPERATOR as never);

    expect(data.map((key) => key.label)).toEqual(['Mine']);
    expect(JSON.stringify(data)).not.toContain('gf_');
  });

  it('revokes a key, and revoking again keeps the first revocation time', async () => {
    const { controller, keys } = createController();
    const { data } = await controller.mint(OPERATOR as never, { label: 'Bot' });

    await controller.revoke(OPERATOR as never, data.id);
    const firstRevokedAt = keys[0].revokedAt;
    await controller.revoke(OPERATOR as never, data.id);

    expect(keys[0].isRevoked).toBe(true);
    expect(keys[0].revokedAt).toBe(firstRevokedAt);
    const listed = await controller.list(OPERATOR as never);
    expect(listed.data[0].isRevoked).toBe(true);
  });

  it("does not revoke another operator's key", async () => {
    const { controller, keys } = createController();
    const { data } = await controller.mint(OTHER_OPERATOR as never, {
      label: 'Theirs',
    });

    await expect(controller.revoke(OPERATOR as never, data.id)).rejects.toThrow(
      'Operator key',
    );
    expect(keys[0].isRevoked).toBe(false);
  });

  it('does not revoke a key that is not an operator key', async () => {
    const { controller, keys, prisma } = createController();
    await prisma.apiKey.create({
      data: {
        metadata: null,
        organizationId: 'org-1',
        scopes: ['videos:read'],
        userId: 'operator-1',
      },
    });

    await expect(controller.revoke(OPERATOR as never, 'key-1')).rejects.toThrow(
      'Operator key',
    );
    expect(keys[0].isRevoked).toBe(false);
  });
});
