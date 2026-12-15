// Import by alias: a relative path resolves to a second ConfigService
// declaration in typecheck, and its private members make the two incompatible.
import type { BaseConfigService, IEnvConfig } from '@genfeedai/config';
import type { ConfigService } from '@libs/config/config.service';

type AnyFunction = (...args: never[]) => unknown;

/**
 * `never` for a member the real service does not have. A stubbed method may
 * return anything; a stubbed value must have the real type.
 */
type ConfigStub<Stub, Service> = {
  [Key in keyof Stub]: Key extends keyof Service
    ? Service[Key] extends AnyFunction
      ? Stub[Key]
      : Service[Key]
    : never;
};

/**
 * The `ConfigService` for specs: pass only the members the test reads. The same
 * object comes back, so spies stay live. A member that the service does not
 * have is a type error.
 *
 * Each app has its own `ConfigService`. The expected type picks it, and the API
 * one is the default, so annotate a standalone variable in the other apps:
 * `const config: ConfigService = asConfigService({ ... })`.
 */
export function asConfigService<
  Stub extends object,
  Service extends BaseConfigService<Partial<IEnvConfig>> = ConfigService,
>(stub: Stub & ConfigStub<Stub, Service>): Service {
  // The one cast: ConfigService has private members, so no object literal can
  // satisfy it.
  return stub as unknown as Service;
}
