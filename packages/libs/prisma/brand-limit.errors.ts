import { Prisma } from '@genfeedai/prisma';

/**
 * A record or brand outside the limit is reported exactly as one that does not
 * exist: Prisma's own "record not found", which the API answers with a 404.
 */
export function brandLimitNotFound(): Prisma.PrismaClientKnownRequestError {
  return new Prisma.PrismaClientKnownRequestError('Record not found', {
    clientVersion: Prisma.prismaVersion.client,
    code: 'P2025',
  });
}
