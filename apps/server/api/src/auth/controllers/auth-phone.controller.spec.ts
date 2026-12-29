import { AuthPhoneController } from '@api/auth/controllers/auth-phone.controller';
import {
  buildGuard,
  keyWithScopes,
  routeContext,
} from '@api/helpers/guards/api-key/api-key-route-scope.fixture';
import { IS_PUBLIC_KEY } from '@libs/decorators/public.decorator';
import { UnauthorizedException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';

const { cancel, confirm, create, scan, session, status } =
  AuthPhoneController.prototype;
const isPublic = (target: object) =>
  Reflect.getMetadata(IS_PUBLIC_KEY, target) === true;

describe('AuthPhoneController', () => {
  it('opens only what the signed-out phone calls', () => {
    expect([scan, session].map(isPublic)).toEqual([true, true]);
    expect(
      [create, status, confirm, cancel, AuthPhoneController].map(isPublic),
    ).toEqual([false, false, false, false, false]);
  });

  it.each([
    ['create', create],
    ['status', status],
    ['confirm', confirm],
    ['cancel', cancel],
  ])('refuses an ordinary API key on %s', async (_route, handler) => {
    const guard = buildGuard(
      keyWithScopes(['brands:write', 'posts:publish', 'videos:create']),
    );
    await expect(
      guard.canActivate(routeContext(AuthPhoneController, handler, 'POST')),
    ).rejects.toThrow(new UnauthorizedException('Insufficient permissions'));
  });
});
