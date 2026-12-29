/**
 * The real controllers behind the real global `CombinedAuthGuard` and the real
 * `ApiKeyAuthGuard`, as production registers them. A sentinel global guard
 * runs next and answers 403, so a key that passes the scope check proves it
 * without running the route.
 */
import { BetterAuthGuard } from '@api/auth/better-auth/guards/better-auth.guard';
import { ApiKeysService } from '@api/collections/api-keys/services/api-keys.service';
import { RequestContextMiddleware } from '@api/common/middleware/request-context.middleware';
import { ApiKeyAuthGuard } from '@api/helpers/guards/api-key/api-key.guard';
import {
  apiKeysServiceWith,
  type ControllerClass,
  keyWithScopes,
} from '@api/helpers/guards/api-key/api-key-route-scope.fixture';
import { CombinedAuthGuard } from '@api/helpers/guards/combined-auth/combined-auth.guard';
import { testId } from '@helpers/testing/test-id.helper';
import { createMockLogger } from '@libs/logger/logger.mock';
import { LoggerService } from '@libs/logger/logger.service';
import { traced } from '@libs/tracing/traced';
import {
  type CanActivate,
  ForbiddenException,
  type INestApplication,
} from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import request from 'supertest';

/** `onModuleInit` and the like. */
const NEST_HOOK = /^on[A-Z]/;

const PAST_SCOPE_CHECK = 'past the scope check';

const sentinel: CanActivate = {
  canActivate: () => {
    throw new ForbiddenException(PAST_SCOPE_CHECK);
  },
};

export type HeldKey = {
  metadata?: Record<string, unknown>;
  scopes: readonly string[];
};

export type ScopeAnswer = 'allowed' | 'refused' | `unexpected ${string}`;

export const createScopeBoundaryApp = traced(
  'createScopeBoundaryApp',
  async (controllers: ControllerClass[]) => {
    let held: HeldKey = { scopes: [] };
    const module = await Test.createTestingModule({
      controllers,
      providers: [
        ApiKeyAuthGuard,
        {
          provide: ApiKeysService,
          useValue: {
            ...apiKeysServiceWith(keyWithScopes([])),
            findByKey: async () =>
              keyWithScopes([...held.scopes], held.metadata ?? null),
          },
        },
        { provide: BetterAuthGuard, useValue: { canActivate: () => false } },
        { provide: LoggerService, useValue: createMockLogger() },
        {
          provide: RequestContextMiddleware,
          useValue: { hydrate: async () => undefined },
        },
        { provide: APP_GUARD, useClass: CombinedAuthGuard },
        { provide: APP_GUARD, useValue: sentinel },
      ],
    })
      // No route runs: the sentinel answers first.
      .useMocker(() => new Proxy({}, { get: idleMember }))
      .compile();
    const app: INestApplication = module.createNestApplication();
    await app.init();

    return {
      close: () => app.close(),
      /** What `METHOD /path/:param` answers a request with this key. */
      ask: async (route: string, key: HeldKey): Promise<ScopeAnswer> => {
        held = key;
        const [method, path] = route.split(' ');
        const url = path.replace(/:\w+/g, () => testId('record'));
        const response = await request(app.getHttpServer())
          [method.toLowerCase() as 'delete' | 'get' | 'patch' | 'post'](url)
          .set('Authorization', 'Bearer gf_test_key');
        const { message } = response.body as { message?: unknown };
        if (response.status === 401 && message === 'Insufficient permissions') {
          return 'refused';
        }
        return response.status === 403 && message === PAST_SCOPE_CHECK
          ? 'allowed'
          : `unexpected ${response.status} ${String(message)}`;
      },
    };
  },
);

/** Constructors may read their services; Nest looks for hooks and `then`. */
function idleMember(_target: object, name: string | symbol) {
  return typeof name === 'symbol' || name === 'then' || NEST_HOOK.test(name)
    ? undefined
    : () => undefined;
}
