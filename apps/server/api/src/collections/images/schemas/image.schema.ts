import type { Ingredient } from '@genfeedai/prisma';

export interface ImageDocument extends Ingredient {
  /** Derived from `thumbnailKey` on read; not a Prisma column. */
  thumbnailUrl?: string | null;
}
