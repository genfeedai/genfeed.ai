import { SuperAdminGuard } from '@api/common/guards/super-admin.guard';
import { AdminAccessGuard } from '@api/endpoints/admin/guards/admin-access.guard';
import { IpWhitelistGuard } from '@api/endpoints/admin/guards/ip-whitelist.guard';
import { McpOperatorAccess } from '@api/endpoints/admin/guards/mcp-operator-access.decorator';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import type { LoggerService } from '@libs/logger/logger.service';
import type { ExecutionContext } from '@nestjs/common';
import { ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';

vi.mock('@genfeedai/config', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@genfeedai/config')>()),
  isSelfHostedDeployment: vi.fn(() => false),
}));

class Reviewed {
  @McpOperatorAccess()
  read() {}

  notReviewed() {}
}

interface FakeUser {
  banned: boolean;
  email: string;
  emailVerified: boolean;
  id: string;
  isDeleted: boolean;
  platformRole: string;
}

const staff: FakeUser = {
  banned: false,
  email: 'ops@genfeed.ai',
  emailVerified: true,
  id: 'user-1',
  isDeleted: false,
  platformRole: 'SUPERADMIN',
};

const operatorUser = {
  isApiKey: true,
  mcpAccessMode: 'admin',
  scopes: ['admin'],
  userId: 'user-1',
};

function build(users: FakeUser[]) {
  const ip = { canActivate: vi.fn().mockReturnValue(true) };
  const superAdmin = { canActivate: vi.fn().mockReturnValue(true) };
  const prisma = {
    user: {
      findFirst: vi.fn(
        async ({ where }: { where: Record<string, unknown> }) =>
          users.find(
            (user) =>
              user.id === where.id &&
              user.banned === where.banned &&
              user.isDeleted === where.isDeleted &&
              user.platformRole === where.platformRole &&
              user.emailVerified === where.emailVerified &&
              user.email
                .toLowerCase()
                .endsWith(
                  (where.email as { endsWith: string }).endsWith.toLowerCase(),
                ),
          ) ?? null,
      ),
    },
  };
  const logger = { log: vi.fn(), warn: vi.fn() };
  const guard = new AdminAccessGuard(
    ip as unknown as IpWhitelistGuard,
    superAdmin as unknown as SuperAdminGuard,
    new Reflector(),
    prisma as unknown as PrismaService,
    logger as unknown as LoggerService,
  );
  return { guard, ip, logger, superAdmin };
}

function contextFor(
  handler: () => void,
  user: Record<string, unknown> | undefined,
): ExecutionContext {
  return {
    getClass: () => Reviewed,
    getHandler: () => handler,
    switchToHttp: () => ({
      getRequest: () => ({
        method: 'GET',
        params: { organizationId: 'org-9' },
        path: '/admin/organizations',
        user,
      }),
    }),
  } as unknown as ExecutionContext;
}

describe('AdminAccessGuard', () => {
  it('lets a live platform operator through a reviewed route without an allowed IP', async () => {
    const { guard, ip, logger } = build([staff]);

    await expect(
      guard.canActivate(contextFor(Reviewed.prototype.read, operatorUser)),
    ).resolves.toBe(true);
    expect(ip.canActivate).not.toHaveBeenCalled();
    expect(logger.log).toHaveBeenCalledWith(
      expect.stringContaining('operator call'),
      expect.objectContaining({ organizationId: 'org-9', userId: 'user-1' }),
    );
  });

  it.each([
    ['demoted', { platformRole: 'USER' }],
    ['banned', { banned: true }],
    ['deleted', { isDeleted: true }],
    ['off the staff domain', { email: 'ops@example.com' }],
    ['unverified', { emailVerified: false }],
  ])(
    'refuses a session whose user was %s after consent',
    async (_label, patch) => {
      const { guard } = build([{ ...staff, ...patch }]);

      await expect(
        guard.canActivate(contextFor(Reviewed.prototype.read, operatorUser)),
      ).rejects.toBeInstanceOf(ForbiddenException);
    },
  );

  it('keeps the IP allowlist for a route that was not reviewed for operators', async () => {
    const { guard, ip } = build([staff]);
    ip.canActivate.mockImplementation(() => {
      throw new ForbiddenException('IP');
    });

    await expect(
      guard.canActivate(
        contextFor(Reviewed.prototype.notReviewed, operatorUser),
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it.each([
    [
      'a key without the admin scope',
      { ...operatorUser, scopes: ['posts:read'] },
    ],
    ['a standard MCP key', { ...operatorUser, mcpAccessMode: 'standard' }],
    ['a browser session', { userId: 'user-1' }],
  ])('does not treat %s as an operator session', async (_label, user) => {
    const { guard, ip, superAdmin } = build([staff]);
    superAdmin.canActivate.mockImplementation(() => {
      throw new ForbiddenException('Super admin access required');
    });

    await expect(
      guard.canActivate(contextFor(Reviewed.prototype.read, user)),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(ip.canActivate).toHaveBeenCalled();
  });

  it('keeps both classic checks for a browser super admin', async () => {
    const { guard, ip, superAdmin } = build([]);

    await expect(
      guard.canActivate(
        contextFor(Reviewed.prototype.read, { userId: 'user-1' }),
      ),
    ).resolves.toBe(true);
    expect(ip.canActivate).toHaveBeenCalled();
    expect(superAdmin.canActivate).toHaveBeenCalled();
  });
});
