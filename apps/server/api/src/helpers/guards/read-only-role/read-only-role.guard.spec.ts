import { MembersService } from '@api/collections/members/services/members.service';
import {
  AnyMemberWrite,
  RolesDecorator,
  SkipRoles,
} from '@api/helpers/decorators/roles/roles.decorator';
import { ApiKeyReadAccess } from '@api/helpers/decorators/scopes/api-key-read-access.decorator';
import { ReadOnlyRoleGuard } from '@api/helpers/guards/read-only-role/read-only-role.guard';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { ApiKeyScope, MemberRole } from '@genfeedai/contracts';
import { testId } from '@helpers/testing/test-id.helper';
import {
  type ExecutionContext,
  HttpException,
  HttpStatus,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';

class PlainController {
  write() {
    return 'write';
  }

  @AnyMemberWrite()
  ownState() {
    return 'own-state';
  }

  @RolesDecorator(MemberRole.OWNER, MemberRole.ADMIN)
  withRoles() {
    return 'roles';
  }

  @SkipRoles()
  discovery() {
    return 'discovery';
  }

  @ApiKeyReadAccess()
  quote() {
    return 'quote';
  }
}

@AnyMemberWrite()
class PersonalController {
  write() {
    return 'personal';
  }
}

const ORGANIZATION_ID = testId('org');
const USER_ID = testId('user');

type RequestShape = {
  method: string;
  user?: Record<string, unknown>;
};

const contextFor = (
  controller: new () => object,
  handlerName: string,
  request: RequestShape,
): ExecutionContext =>
  ({
    getClass: () => controller,
    getHandler: () =>
      (controller.prototype as Record<string, () => unknown>)[handlerName],
    getType: () => 'http',
    switchToHttp: () => ({ getRequest: () => request }),
  }) as unknown as ExecutionContext;

const sessionUser = (overrides: Record<string, unknown> = {}) => ({
  id: USER_ID,
  organizationId: ORGANIZATION_ID,
  userId: USER_ID,
  ...overrides,
});

describe('ReadOnlyRoleGuard', () => {
  const membersService = { findOne: vi.fn() };
  let guard: ReadOnlyRoleGuard;

  const memberWithRole = (role: MemberRole) =>
    membersService.findOne.mockResolvedValue({ role: { key: role } });

  const expectForbidden = async (activation: Promise<boolean>) => {
    const error = await activation.then(
      () => undefined,
      (thrown: unknown) => thrown,
    );
    expect(error).toBeInstanceOf(HttpException);
    expect((error as HttpException).getStatus()).toBe(HttpStatus.FORBIDDEN);
  };

  beforeEach(() => {
    membersService.findOne.mockReset();
    guard = new ReadOnlyRoleGuard(
      new Reflector(),
      membersService as unknown as MembersService,
    );
  });

  describe.each([
    MemberRole.OWNER,
    MemberRole.ADMIN,
    MemberRole.CREATOR,
    MemberRole.USER,
  ])('a %s member', (role) => {
    it('can write', async () => {
      memberWithRole(role);
      await expect(
        guard.canActivate(
          contextFor(PlainController, 'write', {
            method: 'POST',
            user: sessionUser(),
          }),
        ),
      ).resolves.toBe(true);
    });
  });

  describe.each([MemberRole.ANALYTICS, MemberRole.SUPPORT])(
    'a %s member',
    (role) => {
      beforeEach(() => memberWithRole(role));

      it.each(['POST', 'PUT', 'PATCH', 'DELETE'])(
        'is refused on %s without a declaration',
        async (method) => {
          await expectForbidden(
            guard.canActivate(
              contextFor(PlainController, 'write', {
                method,
                user: sessionUser(),
              }),
            ),
          );
        },
      );

      it('can still read', async () => {
        await expect(
          guard.canActivate(
            contextFor(PlainController, 'write', {
              method: 'GET',
              user: sessionUser(),
            }),
          ),
        ).resolves.toBe(true);
      });

      it.each(['ownState', 'withRoles', 'discovery', 'quote'])(
        'passes a handler that declares %s',
        async (handlerName) => {
          await expect(
            guard.canActivate(
              contextFor(PlainController, handlerName, {
                method: 'POST',
                user: sessionUser(),
              }),
            ),
          ).resolves.toBe(true);
        },
      );

      it('passes a controller marked for any member', async () => {
        await expect(
          guard.canActivate(
            contextFor(PersonalController, 'write', {
              method: 'PATCH',
              user: sessionUser(),
            }),
          ),
        ).resolves.toBe(true);
      });
    },
  );

  it('refuses an analytics API key', async () => {
    memberWithRole(MemberRole.ANALYTICS);
    await expectForbidden(
      guard.canActivate(
        contextFor(PlainController, 'write', {
          method: 'POST',
          user: sessionUser({
            isApiKey: true,
            scopes: [ApiKeyScope.ADMIN],
          }),
        }),
      ),
    );
  });

  it('lets a superadmin write whatever the membership says', async () => {
    memberWithRole(MemberRole.SUPPORT);
    await expect(
      guard.canActivate(
        contextFor(PlainController, 'write', {
          method: 'POST',
          user: sessionUser({ isSuperAdmin: true }),
        }),
      ),
    ).resolves.toBe(true);
  });

  it('leaves a non-member to the other guards', async () => {
    membersService.findOne.mockResolvedValue(null);
    await expect(
      guard.canActivate(
        contextFor(PlainController, 'write', {
          method: 'POST',
          user: sessionUser(),
        }),
      ),
    ).resolves.toBe(true);
  });

  it('leaves a request with no user or no organization alone', async () => {
    await expect(
      guard.canActivate(
        contextFor(PlainController, 'write', { method: 'POST' }),
      ),
    ).resolves.toBe(true);
    await expect(
      guard.canActivate(
        contextFor(PlainController, 'write', {
          method: 'POST',
          user: sessionUser({ organizationId: '' }),
        }),
      ),
    ).resolves.toBe(true);
    expect(membersService.findOne).not.toHaveBeenCalled();
  });

  describe('sharing its membership read with RolesGuard', () => {
    let rolesGuard: RolesGuard;

    const writeContext = () =>
      contextFor(PlainController, 'write', {
        method: 'POST',
        user: sessionUser(),
      });

    beforeEach(() => {
      rolesGuard = new RolesGuard(
        new Reflector(),
        membersService as unknown as MembersService,
      );
      // The member is found once; any further read finds nobody.
      membersService.findOne
        .mockResolvedValueOnce({ role: { key: MemberRole.CREATOR } })
        .mockResolvedValue(null);
    });

    it('decides the same request from one read', async () => {
      const context = writeContext();

      await expect(guard.canActivate(context)).resolves.toBe(true);
      await expect(rolesGuard.canActivate(context)).resolves.toBe(true);
    });

    it('reads again for the next request, so a removal applies to it', async () => {
      await expect(guard.canActivate(writeContext())).resolves.toBe(true);

      await expectForbidden(rolesGuard.canActivate(writeContext()));
    });

    it('reads again for an in-process check on the same request', async () => {
      const context = writeContext();
      await expect(guard.canActivate(context)).resolves.toBe(true);

      await expectForbidden(
        rolesGuard.assertRoles(context.switchToHttp().getRequest(), [
          MemberRole.CREATOR,
        ]),
      );
    });

    it('does not carry a read over to another organization', async () => {
      const request = { method: 'POST', user: sessionUser() };
      await expect(
        guard.canActivate(contextFor(PlainController, 'write', request)),
      ).resolves.toBe(true);

      request.user = sessionUser({ organizationId: testId('other-org') });

      await expectForbidden(
        rolesGuard.canActivate(contextFor(PlainController, 'write', request)),
      );
    });
  });

  it('ignores a non-http context', async () => {
    const context = {
      ...contextFor(PlainController, 'write', { method: 'POST' }),
      getType: () => 'rpc',
    } as unknown as ExecutionContext;
    await expect(guard.canActivate(context)).resolves.toBe(true);
  });
});
