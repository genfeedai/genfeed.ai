import { AuthDesktopController } from '@api/auth/controllers/auth-desktop.controller';
import { RequestMethod } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { describe, expect, it } from 'vitest';
import {
  isBetterAuthAdminPath,
  shouldBypassBetterAuthHandler,
} from './better-auth-route-bypass.util';

const DESKTOP_ROUTES = Object.entries(
  Object.getOwnPropertyDescriptors(AuthDesktopController.prototype),
).flatMap(([name, { value: handler }]) => {
  const path: unknown =
    name === 'constructor'
      ? undefined
      : Reflect.getMetadata(PATH_METADATA, handler);
  return typeof path === 'string'
    ? [
        [
          RequestMethod[Reflect.getMetadata(METHOD_METADATA, handler)],
          `/desktop/${path}`,
        ] as const,
      ]
    : [];
});

describe('shouldBypassBetterAuthHandler', () => {
  it('finds the desktop sign-in routes', () => {
    expect(DESKTOP_ROUTES).toContainEqual(['POST', '/desktop/status']);
  });

  it.each(DESKTOP_ROUTES)(
    'lets %s %s reach the desktop sign-in controller',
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
