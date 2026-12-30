import { PushDevicesService } from '@api/services/notifications/push-devices/push-devices.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { guardTenant } from '@api/shared/testing/guard-tenant';
import { runWithTenantContext } from '@libs/prisma/tenant-context';
import { Test, type TestingModule } from '@nestjs/testing';

describe('PushDevicesService', () => {
  let service: PushDevicesService;
  let prisma: {
    organization: { findMany: ReturnType<typeof vi.fn> };
    notificationDevice: {
      findMany: ReturnType<typeof vi.fn>;
      updateMany: ReturnType<typeof vi.fn>;
      upsert: ReturnType<typeof vi.fn>;
    };
  };

  beforeEach(async () => {
    prisma = {
      organization: { findMany: vi.fn().mockResolvedValue([]) },
      notificationDevice: {
        findMany: vi.fn(),
        updateMany: vi.fn(),
        upsert: vi.fn(),
      },
    };
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        PushDevicesService,
        { provide: PrismaService, useValue: prisma },
      ],
    }).compile();

    service = module.get(PushDevicesService);
  });

  it('registers a device token scoped to organization and user, reviving soft-deleted rows', async () => {
    const saved = {
      id: 'dev_1',
      isDeleted: false,
      lastSeenAt: new Date(),
      organizationId: 'org_1',
      platform: 'ios',
      token: 'abc123',
      userId: 'user_1',
    };
    prisma.notificationDevice.upsert.mockResolvedValue(saved);

    const result = await service.register('org_1', 'user_1', {
      platform: 'ios',
      token: '  abc123  ',
    });

    expect(result).toBe(saved);
    expect(prisma.notificationDevice.upsert).toHaveBeenCalledWith({
      create: expect.objectContaining({
        isDeleted: false,
        organizationId: 'org_1',
        platform: 'ios',
        token: 'abc123',
        userId: 'user_1',
      }),
      update: expect.objectContaining({
        isDeleted: false,
        platform: 'ios',
      }),
      where: {
        isDeleted: false,
        organizationId: 'org_1',
        organizationId_userId_token: {
          organizationId: 'org_1',
          token: 'abc123',
          userId: 'user_1',
        },
      },
    });
  });

  it('stops sending to the previous user of the phone when someone else signs in', async () => {
    const token = '5a5a';
    const rows = [
      {
        isDeleted: false,
        organizationId: 'org_old',
        token,
        userId: 'user_old',
      },
      { isDeleted: false, organizationId: 'org_2', token, userId: 'user_1' },
      {
        isDeleted: false,
        organizationId: 'org_old',
        token: '0e0e',
        userId: 'user_old',
      },
    ];
    prisma.organization.findMany.mockResolvedValue([{ id: 'org_old' }]);
    prisma.notificationDevice.updateMany.mockImplementation(
      async ({ data, where }) => {
        guardTenant('notificationDevice.updateMany', { data, where });
        const matches = rows.filter(
          (row) =>
            row.organizationId === where.organizationId &&
            row.token === where.token &&
            row.isDeleted === where.isDeleted &&
            (typeof where.userId === 'string'
              ? row.userId === where.userId
              : row.userId !== where.userId.not),
        );
        for (const row of matches) row.isDeleted = data.isDeleted;
        return { count: matches.length };
      },
    );

    await runWithTenantContext({ organizationId: 'org_1' }, () =>
      service.register('org_1', 'user_1', { platform: 'ios', token }),
    );

    expect(rows.map((row) => row.isDeleted)).toEqual([true, false, false]);
  });

  it('soft-deletes a device token on unregister within tenant scope', async () => {
    prisma.notificationDevice.updateMany.mockResolvedValue({ count: 1 });

    await expect(
      service.unregister('org_1', 'user_1', {
        token: 'abc123',
      }),
    ).resolves.toEqual({ unregistered: true });

    expect(prisma.notificationDevice.updateMany).toHaveBeenCalledWith({
      data: { isDeleted: true },
      where: {
        isDeleted: false,
        organizationId: 'org_1',
        token: 'abc123',
        userId: 'user_1',
      },
    });
  });

  it('soft-deletes invalid tokens reported by Apple without issuing a query for empty arrays', async () => {
    await expect(service.softDeleteTokens('org_1', 'user_1', [])).resolves.toBe(
      0,
    );
    expect(prisma.notificationDevice.updateMany).not.toHaveBeenCalled();

    prisma.notificationDevice.updateMany.mockResolvedValue({ count: 2 });
    await expect(
      service.softDeleteTokens('org_1', 'user_1', [
        'dead01',
        'dead01',
        'dead02',
      ]),
    ).resolves.toBe(2);

    expect(prisma.notificationDevice.updateMany).toHaveBeenCalledWith({
      data: { isDeleted: true },
      where: {
        isDeleted: false,
        organizationId: 'org_1',
        token: {
          in: ['dead01', 'dead02'],
        },
        userId: 'user_1',
      },
    });
  });
});
