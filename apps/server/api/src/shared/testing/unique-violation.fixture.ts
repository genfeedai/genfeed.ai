import { Prisma } from '@genfeedai/prisma';

/**
 * The error a write rejects with when it runs into a unique index, in the shape
 * the PostgreSQL driver adapter gives it. `unique-violation.postgres.spec.ts`
 * holds this against a real database.
 */
export function uniqueViolation(index?: string): Error {
  return new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
    clientVersion: 'in-memory',
    code: 'P2002',
    meta: {
      driverAdapterError: Object.assign(
        new Error('UniqueConstraintViolation'),
        {
          cause: {
            constraint: index ? { index } : undefined,
            kind: 'UniqueConstraintViolation',
            originalCode: '23505',
          },
          name: 'DriverAdapterError',
        },
      ),
    },
  });
}
