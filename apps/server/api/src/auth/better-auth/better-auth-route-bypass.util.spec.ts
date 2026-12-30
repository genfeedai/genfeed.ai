import { AuthModule } from '@api/auth/auth.module';
import { RequestMethod, type Type } from '@nestjs/common';
import {
  METHOD_METADATA,
  MODULE_METADATA,
  PATH_METADATA,
} from '@nestjs/common/constants';
import { describe, expect, it } from 'vitest';
import {
  isBetterAuthAdminPath,
  shouldBypassBetterAuthHandler,
} from './better-auth-route-bypass.util';

function metadataPaths(target: object): string[] {
  const path: unknown = Reflect.getMetadata(PATH_METADATA, target);
  return [path].flat().filter((entry) => typeof entry === 'string');
}

const AUTH_CONTROLLERS: Type[] =
  Reflect.getMetadata(MODULE_METADATA.CONTROLLERS, AuthModule) ?? [];

const AUTH_CONTROLLER_ROUTES = AUTH_CONTROLLERS.flatMap((controller) =>
  metadataPaths(controller)
    .filter((prefix) => prefix === 'auth' || prefix.startsWith('auth/'))
    .flatMap((prefix) =>
      Object.entries(
        Object.getOwnPropertyDescriptors(controller.prototype),
      ).flatMap(([name, { value: handler }]) =>
        name === 'constructor' || typeof handler !== 'function'
          ? []
          : metadataPaths(handler).map(
              (path) =>
                [
                  RequestMethod[Reflect.getMetadata(METHOD_METADATA, handler)],
                  `${prefix}/${path}`.slice('auth'.length).replace(/\/+$/, ''),
                ] as const,
            ),
      ),
    ),
);

describe('shouldBypassBetterAuthHandler', () => {
  it('finds the routes of every auth controller', () => {
    expect(AUTH_CONTROLLER_ROUTES).toEqual(
      expect.arrayContaining([
        ['GET', '/whoami'],
        ['GET', '/bootstrap'],
        ['POST', '/desktop/status'],
        ['POST', '/desktop/sign-out'],
      ]),
    );
  });

  it.each(AUTH_CONTROLLER_ROUTES)(
    'lets %s %s reach its controller',
    (method, path) => {
      expect(shouldBypassBetterAuthHandler(method, path)).toBe(true);
    },
  );

  it.each([
    ['GET', '/bootstrap'],
    ['GET', '/bootstrap/overview'],
    ['GET', '/whoami'],
    ['HEAD', '/bootstrap'],
  ])('bypasses legacy Nest auth route %s %s', (method, path) => {
    expect(shouldBypassBetterAuthHandler(method, path)).toBe(true);
  });

  it('normalizes trailing slashes and query strings', () => {
    expect(
      shouldBypassBetterAuthHandler('GET', '/bootstrap/overview/?fresh=1'),
    ).toBe(true);
  });

  it.each([
    ['GET', '/session'],
    ['GET', '/token'],
    ['GET', '/jwks'],
    ['POST', '/sign-in/magic-link'],
    ['POST', '/request-password-reset'],
    ['POST', '/reset-password'],
    ['GET', '/reset-password/token_123'],
    ['GET', '/callback/google'],
    ['POST', '/bootstrap'],
    ['GET', '/desktop/exchange'],
    // Retired in favour of the PKCE desktop/CLI exchange.
    ['POST', '/cli/token'],
  ])('keeps Better Auth route ownership for %s %s', (method, path) => {
    expect(shouldBypassBetterAuthHandler(method, path)).toBe(false);
  });
});

describe('isBetterAuthAdminPath', () => {
  it.each([
    '/admin',
    '/admin/impersonate-user',
    '/admin/set-role/',
    '//admin//impersonate-user',
    '/ADMIN/Impersonate-User',
    'admin/list-users?limit=1',
    '/%61dmin/impersonate-user',
    '/%41DMIN/set-role',
    '/%2Fadmin/ban-user',
    '/session/../admin/list-users',
    '/session/%2e%2e/admin/list-users',
    '/%252e%252e/admin/list-users',
    '/session/%2e%2e%2fadmin/list-users',
    '\\admin\\list-users',
    '/admin%',
    // The router resolves dots on the raw path first, so the encoded slash
    // is a segment that the `..` removes.
    '/admin/%2f/../list-users',
    '/admin/%2F/%2e%2e/impersonate-user',
  ])('treats %s as an admin plugin path', (path) => {
    expect(isBetterAuthAdminPath(path)).toBe(true);
  });

  it.each([
    '/session',
    '/administrator',
    '/sign-in/magic-link',
    '/',
    '/%61dministrator',
    '/session/%2e%2e/sign-in',
  ])('leaves %s alone', (path) => {
    expect(isBetterAuthAdminPath(path)).toBe(false);
  });
});
