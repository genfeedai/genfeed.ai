import { AuthDevicesController } from '@api/auth/controllers/auth-devices.controller';
import {
  buildGuard,
  keyWithScopes,
  routeContext,
} from '@api/helpers/guards/api-key/api-key-route-scope.fixture';
import { UnauthorizedException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';

const { list, signOut, signOutOthers } = AuthDevicesController.prototype;

describe('AuthDevicesController', () => {
  it.each([
    ['list', list, 'GET'],
    ['signOut', signOut, 'POST'],
    ['signOutOthers', signOutOthers, 'POST'],
  ])('refuses an ordinary API key on %s', async (_route, handler, method) => {
    const guard = buildGuard(
      keyWithScopes(['brands:write', 'posts:publish', 'videos:create']),
    );
    await expect(
      guard.canActivate(routeContext(AuthDevicesController, handler, method)),
    ).rejects.toThrow(new UnauthorizedException('Insufficient permissions'));
  });
});
