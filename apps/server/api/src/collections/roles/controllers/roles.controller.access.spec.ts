import type { MembersService } from '@api/collections/members/services/members.service';
import { RolesController } from '@api/collections/roles/controllers/roles.controller';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import type { ExecutionContext } from '@nestjs/common';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { Reflector } from '@nestjs/core';

/**
 * Role rows are shared by every organization and `RolesGuard` decides access
 * from `member.role.key`. These specs run the real guard against the real
 * controller metadata, so a write route that loses its guard or its role
 * requirement fails here.
 */
describe('RolesController access control', () => {
  const membersService = {
    findOne: vi.fn().mockResolvedValue(null),
  } as unknown as MembersService;
  const guard = new RolesGuard(new Reflector(), membersService);

  const contextFor = (
    handler: (...args: never[]) => unknown,
    user: Record<string, unknown>,
  ): ExecutionContext =>
    ({
      getClass: () => RolesController,
      getHandler: () => handler,
      switchToHttp: () => ({
        getRequest: () => ({
          headers: {},
          params: {},
          query: {},
          user,
        }),
      }),
    }) as unknown as ExecutionContext;

  const ordinaryUser = {
    id: 'user-1',
    isSuperAdmin: false,
    organizationId: 'org-1',
    userId: 'user-1',
  };
  const superAdmin = { ...ordinaryUser, isSuperAdmin: true };

  const writes = [
    ['create', RolesController.prototype.create],
    ['update', RolesController.prototype.update],
    ['remove', RolesController.prototype.remove],
  ] as const;

  it('applies RolesGuard to the controller', () => {
    expect(Reflect.getMetadata(GUARDS_METADATA, RolesController)).toContain(
      RolesGuard,
    );
  });

  it.each(writes)(
    'rejects an ordinary signed-in user on %s',
    async (_name, handler) => {
      await expect(
        guard.canActivate(contextFor(handler, ordinaryUser)),
      ).rejects.toMatchObject({ status: 403 });
    },
  );

  it.each(writes)('allows a super admin on %s', async (_name, handler) => {
    await expect(
      guard.canActivate(contextFor(handler, superAdmin)),
    ).resolves.toBe(true);
  });
});
