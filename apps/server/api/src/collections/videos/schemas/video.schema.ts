import type { Ingredient } from '@genfeedai/prisma';

export type { Ingredient as Video } from '@genfeedai/prisma';

export interface VideoDocument extends Ingredient {
  /** Derived from `thumbnailKey` on read; not a Prisma column. */
  thumbnailUrl?: string | null;
}
