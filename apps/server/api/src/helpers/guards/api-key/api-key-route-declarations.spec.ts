/**
 * Every route the API serves says how API keys may use it: the scopes it needs
 * (`@RequiredScopes()` and the sets built on it), `@ApiKeyReadAccess()`, or
 * `@Public()`. The guard refuses keys on a route that says nothing (#9200).
 *
 * This reads the loaded classes, so it also sees routes inherited from a base
 * controller, which no single source file shows.
 */
import {
  API_KEY_ROUTE_ACCESS_KEY,
  API_KEY_SCOPES_KEY,
  ApiKeyAuthGuard,
} from '@api/helpers/guards/api-key/api-key.guard';
import { IS_PUBLIC_KEY } from '@libs/decorators/public.decorator';
import { RequestMethod } from '@nestjs/common';
import {
  CONTROLLER_WATERMARK,
  GUARDS_METADATA,
  METHOD_METADATA,
  PATH_METADATA,
} from '@nestjs/common/constants';
import { MetadataScanner, Reflector } from '@nestjs/core';

type ControllerClass = abstract new (...args: never[]) => unknown;

const reflector = new Reflector();

function isController(value: unknown): value is ControllerClass {
  return (
    typeof value === 'function' &&
    Reflect.hasOwnMetadata(CONTROLLER_WATERMARK, value)
  );
}

function runsApiKeyGuard(target: object): boolean {
  const guards: unknown[] = Reflect.getMetadata(GUARDS_METADATA, target) ?? [];
  return guards.includes(ApiKeyAuthGuard);
}

/** The routes of a controller, inherited ones too, that declare nothing. */
function undeclaredRoutes(controller: ControllerClass): string[] {
  const prototype = controller.prototype as Record<string, object>;
  return new MetadataScanner().getAllMethodNames(prototype).flatMap((name) => {
    const handler = prototype[name] as () => unknown;
    const method: RequestMethod | undefined = Reflect.getMetadata(
      METHOD_METADATA,
      handler,
    );
    if (method === undefined) {
      return [];
    }
    const targets = [handler, controller];
    const scopes = reflector.getAllAndOverride<string[] | undefined>(
      API_KEY_SCOPES_KEY,
      targets,
    );
    const isDeclared =
      (scopes?.length ?? 0) > 0 ||
      reflector.getAllAndOverride(API_KEY_ROUTE_ACCESS_KEY, targets) !==
        undefined ||
      (reflector.getAllAndOverride(IS_PUBLIC_KEY, targets) === true &&
        !targets.some(runsApiKeyGuard));
    return isDeclared
      ? []
      : [
          `${controller.name}.${name} (${RequestMethod[method]} ${String(
            Reflect.getMetadata(PATH_METADATA, controller),
          )}/${String(Reflect.getMetadata(PATH_METADATA, handler))})`,
        ];
  });
}

describe('API-key route declarations', () => {
  it('has one on every route of every controller', async () => {
    const files = import.meta.glob<Record<string, unknown>>(
      '/src/**/*.controller.ts',
    );
    const modules = await Promise.all(
      Object.values(files).map((load) => load()),
    );
    const controllers = [
      ...new Set(modules.flatMap((module) => Object.values(module))),
    ].filter(isController);

    expect(controllers.length).toBeGreaterThan(200);
    expect(controllers.flatMap(undeclaredRoutes).sort()).toEqual([]);
  }, 180_000);
});
