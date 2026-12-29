import type { BaseCRUDController } from '@api/shared/controllers/base-crud/base-crud.controller';

type InheritedRoute = 'create' | 'findAll' | 'findOne' | 'patch' | 'remove';

type RouteHandler = (this: unknown, ...args: unknown[]) => unknown;

/**
 * Declares the API-key access of the routes a controller inherits from
 * `BaseCRUDController` and does not override, one decorator per route:
 *
 *   @InheritedRouteAccess({
 *     findAll: ApiKeyReadAccess(),
 *     remove: RequiredScopes(ApiKeyScope.ADMIN),
 *   })
 *
 * The inherited handler is one function shared by every controller, so each
 * route gets its own handler here, with the inherited metadata, to carry the
 * declaration. `api-key-route-declarations.spec.ts` fails on a missing one.
 */
export function InheritedRouteAccess(
  access: Partial<Record<InheritedRoute, MethodDecorator>>,
) {
  return (
    controller: abstract new (
      ...args: never[]
    ) => Pick<BaseCRUDController, InheritedRoute>,
  ): void => {
    const prototype = controller.prototype as Record<string, RouteHandler>;

    for (const [route, declare] of Object.entries(access)) {
      if (Object.hasOwn(prototype, route)) {
        throw new Error(
          `${controller.name}.${route} is not inherited: put its decorator on the method.`,
        );
      }
      const inherited = prototype[route];
      const handler: RouteHandler = function (...args) {
        return inherited.apply(this, args);
      };
      // The OpenAPI operation id is built from the handler's name.
      Object.defineProperty(handler, 'name', { value: route });
      for (const key of Reflect.getMetadataKeys(inherited)) {
        Reflect.defineMetadata(
          key,
          Reflect.getMetadata(key, inherited),
          handler,
        );
      }
      const descriptor: PropertyDescriptor = {
        configurable: true,
        enumerable: false,
        value: handler,
        writable: true,
      };
      declare(prototype, route, descriptor);
      Object.defineProperty(prototype, route, descriptor);
    }
  };
}
