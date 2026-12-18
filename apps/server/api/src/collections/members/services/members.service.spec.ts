import { MembersService } from '@api/collections/members/services/members.service';
import { runWithTenantContext } from '@libs/prisma/tenant-context';

vi.mock('@genfeedai/prisma', async () => {
  const { canonicalPrismaMock } = await import(
    '@api/shared/testing/prisma-mock'
  );
  return canonicalPrismaMock();
});

describe('MembersService', () => {
  const prisma = {
    member: {
      count: vi.fn(),
      create: vi.fn(),
      findMany: vi.fn(),
      update: vi.fn(),
    },
    role: { findFirst: vi.fn() },
  };
  const logger = {
    debug: vi.fn(),
    error: vi.fn(),
    log: vi.fn(),
    warn: vi.fn(),
  };

  const userAccessCacheService = { invalidateAll: vi.fn() };
  let service: MembersService;

  beforeEach(() => {
    prisma.member.count.mockReset();
    prisma.member.create.mockReset();
    prisma.member.findMany.mockReset();
    prisma.member.update.mockReset();
    prisma.role.findFirst.mockReset();
    prisma.role.findFirst.mockResolvedValue({ id: 'role_admin', key: 'admin' });
    userAccessCacheService.invalidateAll.mockReset();
    service = new MembersService(
      prisma as never,
      logger as never,
      userAccessCacheService as never,
    );
  });

  it.each([{ isActive: true }, { isDeleted: false }])(
    'cannot restore a Cloud seat above capacity with %j',
    async (update) => {
      vi.stubEnv('GENFEED_CLOUD', '1');
      try {
        const row = {
          id: 'member-1',
          userId: 'user-1',
          organizationId: 'org-1',
          isActive: true,
          isDeleted: false,
        };
        const tx = {
          $queryRaw: async () => [{ subscriptionTier: 'team', seatsLimit: 1 }],
          member: {
            update: async ({
              where,
            }: {
              where: { organizationId: string };
            }) => {
              if (where.organizationId !== row.organizationId)
                throw new Error('Membership not found');
              return row;
            },
            count: async () => 5,
          },
        };
        const db = {
          ...prisma,
          $transaction: async (run: (client: typeof tx) => Promise<unknown>) =>
            run(tx),
        };
        const cloud = new MembersService(
          db as never,
          logger as never,
          userAccessCacheService as never,
        );
        await expect(cloud.patch(row.id, update)).rejects.toThrow(
          'Organization required',
        );
        const activate = (organizationId: string) =>
          runWithTenantContext({ organizationId }, () =>
            cloud.patch(row.id, update),
          );
        await expect(activate('other-org')).rejects.toThrow(
          'Membership not found',
        );
        await expect(activate(row.organizationId)).rejects.toMatchObject({
          response: { code: 'PLAN_LIMIT_EXCEEDED', meta: { limit: 5 } },
        });
      } finally {
        vi.unstubAllEnvs();
      }
    },
  );

  it('maps canonical brandIds to a Prisma relation set on create', async () => {
    prisma.member.create.mockResolvedValue({ id: 'member-1' });

    const created = await service.create({
      brandIds: [
        'cmbrand000000000000000001',
        'cmbrand000000000000000001',
        'cmbrand000000000000000002',
      ],
      currentBrandId: 'cmbrand000000000000000001',
      organizationId: 'cmorganization000000000000001',
      roleId: 'cmrole00000000000000000001',
      userId: 'cmuser0000000000000000001',
    });

    expect(created).toEqual({ id: 'member-1' });
    expect(prisma.member.create).toHaveBeenCalledWith({
      data: {
        brands: {
          set: [
            { id: 'cmbrand000000000000000001' },
            { id: 'cmbrand000000000000000002' },
          ],
        },
        currentBrandId: 'cmbrand000000000000000001',
        organizationId: 'cmorganization000000000000001',
        roleId: 'cmrole00000000000000000001',
        userId: 'cmuser0000000000000000001',
      },
    });
  });

  it('maps canonical brandIds to a Prisma relation set on patch', async () => {
    prisma.member.update.mockResolvedValue({ id: 'member-1' });

    const patched = await service.patch('member-1', { brandIds: [] });

    expect(patched).toEqual({ id: 'member-1' });
    expect(prisma.member.update).toHaveBeenCalledWith({
      data: { brands: { set: [] } },
      where: { id: 'member-1' },
    });
  });

  it.each([{ roleId: 'role_admin' }, { isActive: false }, { brandIds: [] }])(
    'invalidates identity, context and bootstrap after a membership change: %j',
    async (update) => {
      prisma.member.update.mockResolvedValue({
        id: 'member-1',
        userId: 'user-1',
        organizationId: 'org-1',
      });
      await service.patch('member-1', update);
      expect(userAccessCacheService.invalidateAll).toHaveBeenCalledWith(
        'user-1',
      );
      expect(prisma.member.update.mock.invocationCallOrder[0]).toBeLessThan(
        userAccessCacheService.invalidateAll.mock.invocationCallOrder[0],
      );
    },
  );

  it('writes the denormalized roleKey from the assigned role on a role change', async () => {
    prisma.member.update.mockResolvedValue({ id: 'member-1' });

    const patched = await service.patch('member-1', { roleId: 'role_admin' });

    expect(patched).toEqual({ id: 'member-1' });
    expect(prisma.role.findFirst).toHaveBeenCalledWith({
      select: { id: true, key: true },
      where: { id: 'role_admin', isDeleted: false },
    });
    expect(prisma.member.update).toHaveBeenCalledWith({
      data: { roleId: 'role_admin', roleKey: 'admin' },
      where: { id: 'member-1' },
    });
  });

  it('rejects an unknown role without writing', async () => {
    prisma.role.findFirst.mockResolvedValue(null);

    await expect(
      service.patch('member-1', { roleId: 'role_missing' }),
    ).rejects.toThrow('Role not found');
    expect(prisma.member.update).not.toHaveBeenCalled();
  });

  it('invalidates access after brand assignment changes', async () => {
    prisma.member.update.mockResolvedValue({
      id: 'member-1',
      userId: 'user-1',
    });
    await service.patch('member-1', { brandIds: [] });
    expect(userAccessCacheService.invalidateAll).toHaveBeenCalledWith('user-1');
  });

  it('invalidates the removed member user bootstrap after soft deletion', async () => {
    const member = {
      id: 'member-1',
      isDeleted: true,
      organizationId: 'org-1',
      userId: 'user-1',
    };
    prisma.member.update.mockResolvedValue(member);

    await expect(service.remove('member-1')).resolves.toMatchObject(member);

    expect(prisma.member.update).toHaveBeenCalledWith({
      data: { isDeleted: true },
      where: { id: 'member-1' },
    });
    expect(userAccessCacheService.invalidateAll).toHaveBeenCalledWith('user-1');
    expect(prisma.member.update.mock.invocationCallOrder[0]).toBeLessThan(
      userAccessCacheService.invalidateAll.mock.invocationCallOrder[0],
    );
  });

  it('does not invalidate bootstrap when removal finds no member', async () => {
    prisma.member.update.mockResolvedValue(null);

    await expect(service.remove('member-1')).resolves.toBeNull();

    expect(userAccessCacheService.invalidateAll).not.toHaveBeenCalled();
  });

  it('does not invalidate bootstrap when removal fails', async () => {
    prisma.member.update.mockRejectedValue(new Error('Removal failed'));

    await expect(service.remove('member-1')).rejects.toThrow('Removal failed');

    expect(userAccessCacheService.invalidateAll).not.toHaveBeenCalled();
  });

  it('returns active organization members as team mentions', async () => {
    prisma.member.findMany.mockResolvedValue([
      {
        id: 'member-1',
        role: { key: 'admin', label: 'Admin' },
        roleKey: 'admin',
        user: {
          avatar: 'https://cdn.test/avatar.png',
          email: 'ada@example.com',
          firstName: 'Ada',
          handle: 'ada',
          id: 'user-1',
          isDeleted: false,
          lastName: 'Lovelace',
          name: null,
          platformRole: 'USER',
        },
      },
      {
        id: 'member-2',
        role: { key: 'agent_operator', label: 'Agent Operator' },
        roleKey: 'agent_operator',
        user: {
          avatar: null,
          email: 'agent@example.com',
          firstName: null,
          handle: 'agent',
          id: 'user-2',
          isDeleted: false,
          lastName: null,
          name: 'Agent Ops',
          platformRole: 'USER',
        },
      },
      {
        id: 'member-3',
        role: { key: 'member', label: 'Member' },
        roleKey: 'member',
        user: {
          avatar: null,
          email: 'deleted@example.com',
          firstName: null,
          handle: 'deleted',
          id: 'user-3',
          isDeleted: true,
          lastName: null,
          name: null,
          platformRole: 'USER',
        },
      },
    ]);

    const result = await service.listTeamMentions('org-1');

    expect(prisma.member.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        take: 50,
        where: {
          isActive: true,
          isDeleted: false,
          organizationId: 'org-1',
        },
      }),
    );
    expect(result).toEqual([
      {
        avatar: 'https://cdn.test/avatar.png',
        displayName: 'Ada Lovelace',
        id: 'member-1',
        isAgent: false,
        role: 'Admin',
      },
      {
        avatar: undefined,
        displayName: 'Agent Ops',
        id: 'member-2',
        isAgent: true,
        role: 'Agent Operator',
      },
    ]);
  });

  it('does not query without organization scope', async () => {
    const result = await service.listTeamMentions('');

    expect(result).toEqual([]);
    expect(prisma.member.findMany).not.toHaveBeenCalled();
  });

  it('finds active memberships by canonical user id during access discovery', async () => {
    prisma.member.findMany.mockResolvedValue([
      { id: 'member-1', organizationId: 'org-1', userId: 'user-1' },
    ]);

    const result = await service.findActiveForUserAccess('user-1');

    expect(result).toEqual([
      { id: 'member-1', organizationId: 'org-1', userId: 'user-1' },
    ]);
    expect(prisma.member.findMany).toHaveBeenCalledWith({
      where: {
        isActive: true,
        isDeleted: false,
        userId: 'user-1',
      },
    });
  });

  it('rejects access discovery membership lookup without a user id', async () => {
    await expect(service.findActiveForUserAccess('')).rejects.toThrow(
      'findActiveForUserAccess requires userId',
    );
    expect(prisma.member.findMany).not.toHaveBeenCalled();
  });

  it('counts members via a database count instead of loading every row', async () => {
    prisma.member.count.mockResolvedValue(3);

    const result = await service.count({
      isDeleted: false,
      organizationId: 'org-1',
    });

    expect(result).toBe(3);
    expect(prisma.member.count).toHaveBeenCalledWith({
      where: { isDeleted: false, organizationId: 'org-1' },
    });
  });
});

describe('MembersService installed apps (#5502)', () => {
  const tx = {
    $queryRaw: vi.fn(),
    member: {
      findFirst: vi.fn(),
      update: vi.fn(),
    },
  };
  const prisma = {
    $transaction: vi.fn(
      async (callback: (client: typeof tx) => Promise<unknown>) => callback(tx),
    ),
    member: { findFirst: vi.fn() },
  };
  let service: MembersService;

  beforeEach(() => {
    vi.clearAllMocks();
    service = new MembersService(
      prisma as never,
      { debug: vi.fn(), error: vi.fn(), log: vi.fn(), warn: vi.fn() } as never,
      { invalidateAll: vi.fn() } as never,
    );
  });

  it('reads the caller membership in its organization and drops unknown ids', async () => {
    prisma.member.findFirst.mockResolvedValue({
      installedAppIds: ['turbo', 'retired', 'messages', 'turbo', 'clipper'],
    });

    await expect(
      service.findInstalledAppIds('org-1', 'user-1'),
    ).resolves.toEqual(['turbo', 'clipper']);
    expect(prisma.member.findFirst).toHaveBeenCalledWith({
      orderBy: { createdAt: 'asc' },
      select: { installedAppIds: true },
      where: { isDeleted: false, organizationId: 'org-1', userId: 'user-1' },
    });
  });

  it('returns null without a live membership', async () => {
    prisma.member.findFirst.mockResolvedValue(null);
    await expect(
      service.findInstalledAppIds('org-1', 'user-1'),
    ).resolves.toBeNull();

    tx.$queryRaw.mockResolvedValue([]);
    await expect(
      service.setAppInstalled('org-1', 'user-1', 'turbo', true),
    ).resolves.toBeNull();
    expect(tx.member.update).not.toHaveBeenCalled();
  });

  it('appends an installation to the locked membership row', async () => {
    tx.$queryRaw.mockResolvedValue([{ id: 'member-1' }]);
    tx.member.findFirst.mockResolvedValue({ installedAppIds: ['storyboard'] });

    await expect(
      service.setAppInstalled('org-1', 'user-1', 'turbo', true),
    ).resolves.toEqual(['storyboard', 'turbo']);

    const [lockQuery] = tx.$queryRaw.mock.calls[0] as [
      { sql: string; values: unknown[] },
    ];
    expect(lockQuery.sql).toContain('FOR UPDATE');
    expect(lockQuery.values).toEqual(['org-1', 'user-1']);
    expect(tx.member.findFirst).toHaveBeenCalledWith({
      select: { installedAppIds: true },
      where: { id: 'member-1', isDeleted: false, organizationId: 'org-1' },
    });
    expect(tx.member.update).toHaveBeenCalledWith({
      data: { installedAppIds: ['storyboard', 'turbo'] },
      where: { id: 'member-1', isDeleted: false, organizationId: 'org-1' },
    });
  });

  it('removes only the uninstalled app', async () => {
    tx.$queryRaw.mockResolvedValue([{ id: 'member-1' }]);
    tx.member.findFirst.mockResolvedValue({
      installedAppIds: ['storyboard', 'turbo', 'motion'],
    });

    await expect(
      service.setAppInstalled('org-1', 'user-1', 'turbo', false),
    ).resolves.toEqual(['storyboard', 'motion']);
    expect(tx.member.update).toHaveBeenCalledWith({
      data: { installedAppIds: ['storyboard', 'motion'] },
      where: { id: 'member-1', isDeleted: false, organizationId: 'org-1' },
    });
  });

  it('does not write when the installation already matches', async () => {
    tx.$queryRaw.mockResolvedValue([{ id: 'member-1' }]);
    tx.member.findFirst.mockResolvedValue({ installedAppIds: ['turbo'] });

    await expect(
      service.setAppInstalled('org-1', 'user-1', 'turbo', true),
    ).resolves.toEqual(['turbo']);
    await expect(
      service.setAppInstalled('org-1', 'user-1', 'clipper', false),
    ).resolves.toEqual(['turbo']);
    expect(tx.member.update).not.toHaveBeenCalled();
  });
});
