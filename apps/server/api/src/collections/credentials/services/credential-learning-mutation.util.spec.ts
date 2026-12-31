import { LearningFenceEscalationError } from '@api/collections/content-learning/services/learning-dependency.service';
import {
  patchCredentialsWithLearning,
  prepareCredentialPatch,
  reconcileCredentialWithLearning,
  removeCredentialWithLearning,
} from '@api/collections/credentials/services/credential-learning-mutation.util';
import {
  createInMemoryPrisma,
  createInMemoryTables,
} from '@api/shared/testing/in-memory-tables';
import { describe, expect, it, vi } from 'vitest';

const GLOBAL_EXCLUSIVE = 'pg_advisory_xact_lock(5728, 1)';
const GLOBAL_SHARED = 'pg_advisory_xact_lock_shared(5728, 1)';
const context = {
  logger: { debug: vi.fn() },
  normalizeData: (value: unknown) => value,
  normalizeDocument: (value: unknown) => value,
} as never;

function fixture(organizationId: string | null) {
  const row = {
    id: 'cred',
    organizationId,
    brandId: organizationId ? 'brand' : null,
    isDeleted: false,
    isConnected: true,
    platform: 'TWITTER',
    externalId: 'x',
  };
  const sql: string[] = [];
  const tx = {
    $queryRaw: vi.fn(async (query: unknown) => {
      sql.push(
        Array.isArray(query)
          ? query.join(' ')
          : ((query as { sql?: string }).sql ?? ''),
      );
      return [{ id: 'locked' }];
    }),
    brand: { findFirst: vi.fn().mockResolvedValue({ id: 'brand' }) },
    credential: {
      findMany: vi.fn().mockResolvedValue([row]),
      findFirst: vi.fn().mockResolvedValue(row),
      update: vi.fn().mockResolvedValue(row),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    contentLearningAccount: {
      findMany: vi.fn().mockResolvedValue([]),
      findFirst: vi.fn().mockResolvedValue(null),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    contentLearningDependency: {
      findMany: vi.fn().mockResolvedValue([]),
      findFirst: vi.fn().mockResolvedValue(null),
    },
  };
  return { sql, tx };
}
const has = (sql: string[], needle: string) =>
  sql.some((entry) => entry.includes(needle));

describe('credential learning mutation fence scope (#6158)', () => {
  it('patch of an org-owned credential takes the org fence, never the global exclusive fence', async () => {
    const { sql, tx } = fixture('org');
    await (
      await prepareCredentialPatch(tx as never, context, 'cred', {
        accessToken: 'refreshed',
      })
    )(tx as never, 'organization');
    // A global exclusive fence would stall every other organization's post edits and publishes.
    expect(has(sql, GLOBAL_EXCLUSIVE)).toBe(false);
    expect(has(sql, GLOBAL_SHARED)).toBe(true);
    expect(has(sql, 'pg_advisory_xact_lock(')).toBe(true);
  });

  it('remove of an org-owned credential takes the org fence', async () => {
    const { sql, tx } = fixture('org');
    await removeCredentialWithLearning(
      tx as never,
      context,
      'cred',
      'organization',
    );
    expect(has(sql, GLOBAL_EXCLUSIVE)).toBe(false);
    expect(has(sql, GLOBAL_SHARED)).toBe(true);
  });

  it('reconcile of an org-owned credential takes the org fence', async () => {
    const { sql, tx } = fixture('org');
    await reconcileCredentialWithLearning(
      tx as never,
      context,
      {
        connectionUpdate: {},
        externalId: 'x',
        id: 'cred',
        organizationId: 'org',
        profileUpdate: {},
      },
      'organization',
    ).catch(() => undefined);
    expect(has(sql, GLOBAL_EXCLUSIVE)).toBe(false);
    expect(has(sql, GLOBAL_SHARED)).toBe(true);
  });

  it('connecting a YouTube channel again keeps the data of that person in that brand only', async () => {
    const dueAt = new Date('2027-01-06T00:00:00.000Z');
    const channel = {
      brandId: 'brand',
      dataDeletionDueAt: dueAt,
      externalId: 'channel',
      isConnected: false,
      isDeleted: true,
      organizationId: 'org',
      platform: 'YOUTUBE',
      userId: 'member',
    };
    const tables = createInMemoryTables();
    tables.insert('brand', {
      id: 'brand',
      isDeleted: false,
      organizationId: 'org',
    });
    tables.insert('credential', {
      ...channel,
      id: 'colleague',
      userId: 'colleague',
    });
    tables.insert('credential', { ...channel, id: 'earlier' });
    tables.insert('credential', {
      ...channel,
      brandId: 'other',
      id: 'other-brand',
    });
    tables.insert('credential', {
      ...channel,
      dataDeletionDueAt: null,
      externalId: null,
      id: 'cred',
      isDeleted: false,
    });

    await reconcileCredentialWithLearning(
      // Only the row locks need SQL.
      createInMemoryPrisma(tables, {
        methods: { $queryRaw: async () => [{ id: 'locked' }] },
      }) as never,
      context,
      {
        connectionUpdate: {},
        externalId: 'channel',
        id: 'cred',
        organizationId: 'org',
        profileUpdate: {},
      },
      'organization',
    );

    expect(
      Object.fromEntries(
        tables
          .table('credential')
          .map((row) => [row.id, row.dataDeletionDueAt]),
      ),
    ).toEqual({
      colleague: dueAt,
      cred: null,
      earlier: null,
      'other-brand': dueAt,
    });
  });

  it('an escalated rerun takes the global exclusive fence', async () => {
    const { sql, tx } = fixture('org');
    await (
      await prepareCredentialPatch(tx as never, context, 'cred', {
        accessToken: 'refreshed',
      })
    )(tx as never, 'global');
    expect(has(sql, GLOBAL_EXCLUSIVE)).toBe(true);
  });

  it('a null-org credential keeps the global exclusive fence', async () => {
    const { sql, tx } = fixture(null);
    await (
      await prepareCredentialPatch(tx as never, context, 'cred', {
        accessToken: 'refreshed',
      })
    )(tx as never, 'organization');
    expect(has(sql, GLOBAL_EXCLUSIVE)).toBe(true);
  });

  it('a cross-org bulk patch keeps the global exclusive fence', async () => {
    const { sql, tx } = fixture('org');
    await patchCredentialsWithLearning(
      tx as never,
      context,
      { isDeleted: false },
      { isConnected: false },
    );
    expect(has(sql, GLOBAL_EXCLUSIVE)).toBe(true);
  });

  it('escalates when the credential changed organization after the owner read', async () => {
    const { tx } = fixture('org');
    tx.credential.findMany.mockResolvedValue([
      { ...(await tx.credential.findFirst()), organizationId: 'other' },
    ]);
    await expect(
      (
        await prepareCredentialPatch(tx as never, context, 'cred', {
          accessToken: 'refreshed',
        })
      )(tx as never, 'organization'),
    ).rejects.toBeInstanceOf(LearningFenceEscalationError);
  });

  it('a single-credential patch reads the credential once outside the row lock', async () => {
    const { tx } = fixture('org');
    await (
      await prepareCredentialPatch(tx as never, context, 'cred', {
        accessToken: 'refreshed',
      })
    )(tx as never, 'organization');
    // Only the pre-fence owner read remains; the before and after snapshots come from the locked rows and the update result.
    expect(tx.credential.findFirst).toHaveBeenCalledTimes(1);
  });

  it('a patch that changes the connection state invalidates the credential learning sources', async () => {
    const { tx } = fixture('org');
    tx.credential.update.mockResolvedValue({
      ...(await tx.credential.findFirst()),
      isConnected: false,
    });
    tx.credential.findFirst.mockClear();
    await (
      await prepareCredentialPatch(tx as never, context, 'cred', {
        isConnected: false,
      })
    )(tx as never, 'organization');
    const lookups = tx.contentLearningDependency.findMany.mock.calls.map(
      ([args]) => (args as { where: { sourceId?: string } }).where.sourceId,
    );
    expect(lookups).toContain('cred');
  });

  it('a patch that leaves the learning-relevant fields alone does not invalidate', async () => {
    const { tx } = fixture('org');
    await (
      await prepareCredentialPatch(tx as never, context, 'cred', {
        accessToken: 'refreshed',
      })
    )(tx as never, 'organization');
    expect(tx.contentLearningDependency.findMany).not.toHaveBeenCalled();
  });

  it('a delete invalidates the credential learning sources from the update result', async () => {
    const { tx } = fixture('org');
    tx.credential.update.mockResolvedValue({
      ...(await tx.credential.findFirst()),
      isDeleted: true,
    });
    await removeCredentialWithLearning(
      tx as never,
      context,
      'cred',
      'organization',
    );
    const lookups = tx.contentLearningDependency.findMany.mock.calls.map(
      ([args]) => (args as { where: { sourceId?: string } }).where.sourceId,
    );
    expect(lookups).toContain('cred');
  });

  it('a disconnect clears the provider tokens with the soft delete', async () => {
    const { tx } = fixture('org');
    await removeCredentialWithLearning(
      tx as never,
      context,
      'cred',
      'organization',
    );
    const [{ data }] = tx.credential.update.mock.calls[0] as [
      { data: Record<string, unknown> },
    ];
    expect(data).toMatchObject({
      accessToken: null,
      accessTokenSecret: null,
      isConnected: false,
      isDeleted: true,
      oauthToken: null,
      refreshToken: null,
    });
  });
});
