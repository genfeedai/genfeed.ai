import type { Ingredient } from '@genfeedai/prisma';

export interface AvatarDocument extends Ingredient {
  /** Derived from `thumbnailKey` on read; not a Prisma column. */
  thumbnailUrl?: string | null;
}
