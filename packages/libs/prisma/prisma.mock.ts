import type { PrismaService } from '@libs/prisma/prisma.service';

type AnyFunction = (...args: never[]) => unknown;

/**
 * `never` for a stubbed method the real model does not have. Data is allowed,
 * because in-memory fakes keep their rows next to the methods.
 */
type KnownMethods<Stub, Real> = {
  [Key in keyof Stub]: string extends Key
    ? Stub[Key]
    : Key extends keyof Real
      ? Stub[Key]
      : Stub[Key] extends AnyFunction
        ? never
        : Stub[Key];
};

type PrismaStub<Stub> = {
  [Key in keyof Stub]: string extends Key
    ? Stub[Key]
    : Key extends keyof PrismaService
      ? PrismaService[Key] extends AnyFunction
        ? Stub[Key]
        : KnownMethods<Stub[Key], PrismaService[Key]>
      : never;
};

/**
 * The `PrismaService` for specs: pass the stubbed models, or the real client a
 * database spec connected. The same object comes back, so spies stay live.
 * A model or method that Prisma does not have is a type error.
 */
export function asPrismaService<Stub extends object>(
  client: Stub & PrismaStub<Stub>,
): PrismaService {
  // The one cast: no partial stub can satisfy the whole client.
  return client as unknown as PrismaService;
}
