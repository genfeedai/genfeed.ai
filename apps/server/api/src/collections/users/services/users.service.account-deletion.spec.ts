import { UsersService } from '@api/collections/users/services/users.service';
import { guardTenant } from '@api/shared/testing/guard-tenant';
import {
  createInMemoryPrisma,
  createInMemoryTables,
  type Row,
} from '@api/shared/testing/in-memory-tables';
import { MemberRole } from '@genfeedai/contracts';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { runWithTenantContext } from '@libs/prisma/tenant-context';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.unmock('@genfeedai/prisma');

const NOW = new Date('2026-12-29T09:00:00Z');

type Mate = { member?: Row; role?: MemberRole; user?: Row };

/** `owner` owns one workspace; `mate` is whatever the case makes of them. */
function createWorld(mate?: Mate) {
  const tables = createInMemoryTables({
    defaults: {
      member: { isActive: true, isDeleted: false },
      organization: { isDeleted: false },
      user: { deletionRequestedAt: null, isDeleted: false },
    },
    relations: {
      member: {
        role: { from: 'roleId', table: 'role', to: 'id' },
        user: { from: 'userId', table: 'user', to: 'id' },
      },
      credential: {
        organization: {
          from: 'organizationId',
          table: 'organization',
          to: 'id',
        },
      },
      organization: {
        members: {
          from: 'id',
          isMany: true,
          table: 'member',
          to: 'organizationId',
        },
      },
    },
  });
  for (const key of [MemberRole.OWNER, MemberRole.ADMIN])
    tables.insert('role', { id: key, key });
  tables.insert('user', { id: 'owner' });
  tables.insert('organization', { id: 'org', userId: 'owner' });
  tables.insert('credential', {
    dataDeletionDueAt: null,
    id: 'channel',
    organizationId: 'org',
    platform: 'YOUTUBE',
  });
  tables.insert('member', {
    id: 'm-owner',
    organizationId: 'org',
    roleId: MemberRole.OWNER,
    userId: 'owner',
  });
  if (mate) {
    tables.insert('user', { id: 'mate', ...mate.user });
    tables.insert('member', {
      id: 'm-mate',
      organizationId: 'org',
      roleId: mate.role ?? MemberRole.ADMIN,
      userId: 'mate',
      ...mate.member,
    });
  }
  const service = new UsersService(
    asPrismaService(
      createInMemoryPrisma(tables, { onQuery: guardTenant }) as object,
    ),
    createMockLogger(),
  );
  const requestedAt = (id: string) =>
    tables.table('user').find((user) => user.id === id)?.deletionRequestedAt;
  const channelDeletedOn = () =>
    tables.table('credential')[0]?.dataDeletionDueAt;
  return { channelDeletedOn, requestedAt, service, tables };
}

describe('UsersService account deletion requests', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it.each<[string, Mate | undefined]>([
    ['works alone', undefined],
    ['shares it with another owner', { role: MemberRole.OWNER }],
    ['has only teammates who were removed', { member: { isDeleted: true } }],
    [
      'has only teammates who are no longer active',
      { member: { isActive: false } },
    ],
    ['has only teammates whose account is gone', { user: { isDeleted: true } }],
  ])('records the request when the owner %s', async (_name, mate) => {
    const { requestedAt, service } = createWorld(mate);
    await service.requestAccountDeletion('owner');
    expect(requestedAt('owner')).toEqual(NOW);
  });

  it.each<[string, Mate]>([
    ['is not an owner', {}],
    [
      'is an owner who is leaving too',
      { role: MemberRole.OWNER, user: { deletionRequestedAt: NOW } },
    ],
  ])(
    'asks for a transfer first when the active teammate %s',
    async (_name, mate) => {
      const { requestedAt, service } = createWorld(mate);
      await expect(service.requestAccountDeletion('owner')).rejects.toThrow(
        'Transfer ownership',
      );
      expect(requestedAt('owner')).toBeNull();
    },
  );

  it('lets a member who owns nothing ask, and touches nobody else', async () => {
    const { requestedAt, service, tables } = createWorld({});
    await service.requestAccountDeletion('mate');
    expect(requestedAt('mate')).toEqual(NOW);
    expect(requestedAt('owner')).toBeNull();
    expect(tables.table('user').every((user) => !user.isDeleted)).toBe(true);
  });

  it.each<[string, Mate | undefined, Date | null]>([
    ['nobody else uses', undefined, new Date('2027-01-04T09:00:00Z')],
    ['another owner keeps', { role: MemberRole.OWNER }, null],
  ])(
    'dates the YouTube data of a workspace %s',
    async (_name, mate, expected) => {
      const { channelDeletedOn, service } = createWorld(mate);
      await service.requestAccountDeletion('owner');
      expect(channelDeletedOn()).toEqual(expected);
    },
  );

  it('covers every workspace that ends, from whichever one is open', async () => {
    const { service, tables } = createWorld();
    tables.insert('organization', { id: 'second', userId: 'owner' });
    tables.insert('member', {
      id: 'm-second',
      organizationId: 'second',
      roleId: MemberRole.OWNER,
      userId: 'owner',
    });
    tables.insert('credential', {
      // Access removed at Google allows longer than an account deletion does.
      dataDeletionDueAt: new Date('2027-01-20T09:00:00Z'),
      id: 'second-channel',
      organizationId: 'second',
      platform: 'YOUTUBE',
    });

    await runWithTenantContext({ organizationId: 'org' }, () =>
      service.requestAccountDeletion('owner'),
    );

    expect(
      tables.table('credential').map((row) => row.dataDeletionDueAt),
    ).toEqual([
      new Date('2027-01-04T09:00:00Z'),
      new Date('2027-01-04T09:00:00Z'),
    ]);
  });

  it('keeps the date of the first request', async () => {
    const { requestedAt, service } = createWorld();
    await service.requestAccountDeletion('owner');
    vi.setSystemTime(NOW.getTime() + 60_000);
    await service.requestAccountDeletion('owner');
    expect(requestedAt('owner')).toEqual(NOW);
  });
});
