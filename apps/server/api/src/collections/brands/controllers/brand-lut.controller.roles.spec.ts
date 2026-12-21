import { BrandLutController } from '@api/collections/brands/controllers/brand-lut.controller';
import type { MembersService } from '@api/collections/members/services/members.service';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { MemberRole } from '@genfeedai/contracts';
import { testId } from '@helpers/testing/test-id.helper';
import type { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';

const ORGANIZATION_ID = testId('org-lut');
const USER_ID = testId('user-lut');

const activate = (
  handler: (...args: never[]) => unknown,
  roleKey: MemberRole,
) => {
  const guard = new RolesGuard(new Reflector(), {
    findOne: async () => ({ role: { key: roleKey } }),
  } as unknown as MembersService);

  return guard.canActivate({
    getClass: () => BrandLutController,
    getHandler: () => handler,
    switchToHttp: () => ({
      getRequest: () => ({
        body: {},
        params: { brandId: testId('brand-lut') },
        user: { organizationId: ORGANIZATION_ID, userId: USER_ID },
      }),
    }),
  } as unknown as ExecutionContext);
};

describe.each([
  ['PUT', BrandLutController.prototype.upload],
  ['DELETE', BrandLutController.prototype.remove],
] as const)('%s brands/:brandId/lut roles', (_method, handler) => {
  it.each([MemberRole.OWNER, MemberRole.ADMIN])(
    'allows the %s role',
    async (role) => {
      await expect(activate(handler, role)).resolves.toBe(true);
    },
  );

  it.each([
    MemberRole.CREATOR,
    MemberRole.ANALYTICS,
    MemberRole.USER,
    MemberRole.SUPPORT,
  ])('refuses the %s role', async (role) => {
    await expect(activate(handler, role)).rejects.toMatchObject({
      status: 403,
    });
  });
});
