import {
  ActivityKey,
  isMediaGenerationKey,
  parseActivityKey,
} from '@genfeedai/contracts';
import { Prisma } from '@genfeedai/prisma';

/**
 * The feed shows one row per generation and one per post. The other rows, a
 * generation's credit charges and a post's older events, carry the id of the
 * row that stands for them in `foldedIntoId`. The recording API keeps that mark
 * (`foldActivities`); the filters here read it.
 */

export const CHARGE_MODEL = 'CreditTransaction';

/** The events that tell one post's story; the feed folds them into one row. */
export const POST_EVENT_KEYS: readonly string[] = [
  ActivityKey.POST_LIFECYCLE_TRANSITION,
  ActivityKey.POST_PUBLISHED,
];

export const MEDIA_GENERATION_KEYS: string[] = Object.values(
  ActivityKey,
).filter((key) => isMediaGenerationKey(key));

const FAILED_GENERATION_KEYS = MEDIA_GENERATION_KEYS.filter(
  (key) => parseActivityKey(key).lifecycle === 'failed',
);

/** The keys a generation's row can hold when it fails. */
export const FAILABLE_GENERATION_KEYS = MEDIA_GENERATION_KEYS.filter((key) =>
  ['failed', 'processing'].includes(parseActivityKey(key).lifecycle),
);

export const TRANSFORM_PROCESSING_KEYS = MEDIA_GENERATION_KEYS.filter((key) => {
  const { lifecycle, operation } = parseActivityKey(key);
  return lifecycle === 'processing' && operation !== 'generate';
});

export const PLAIN_FAILED_KEYS = FAILED_GENERATION_KEYS.filter(
  (key) => parseActivityKey(key).operation === 'generate',
);

/** Every way a row can be unread: marked so, or never opened. */
export const UNREAD_WHERE: Prisma.ActivityWhereInput = {
  OR: [
    { data: { equals: false, path: ['isRead'] } },
    { data: { equals: Prisma.AnyNull, path: ['isRead'] } },
    { data: { equals: Prisma.AnyNull } },
  ],
};

/**
 * Rows another row really stands for. A failed generation shows no cost, so its
 * charges list on their own.
 */
export const FOLDED_WHERE = {
  foldedInto: { is: { action: { notIn: FAILED_GENERATION_KEYS } } },
  isDeleted: false,
} satisfies Prisma.ActivityWhereInput;

/**
 * The folded rows a reader may learn about through the row that stands for
 * them. A member limited to some brands never reads a charge outside those,
 * such as one that belongs to no brand; a post shows its whole trail.
 */
export function readableFoldedRows(
  memberBrandIds?: readonly string[],
): Prisma.ActivityWhereInput {
  if (!memberBrandIds) return {};
  return {
    OR: [
      { brandId: { in: [...memberBrandIds] } },
      { action: { in: [...POST_EVENT_KEYS] } },
    ],
  };
}

/**
 * Rows a list shows on their own: the ones nothing stands for, and the ones
 * whose stand-in this list leaves out. Pass the list's own limits; each case is
 * spelled out because a SQL `NOT` would skip a stand-in with a null column.
 */
export function standaloneRows({
  brandIds,
  isDeleted,
  userId,
}: {
  brandIds?: string[];
  isDeleted: boolean;
  userId?: string;
}): Prisma.ActivityWhereInput {
  const standInIs = (is: Prisma.ActivityWhereInput) => ({ foldedInto: { is } });
  return {
    OR: [
      { foldedIntoId: null },
      standInIs({ isDeleted: !isDeleted }),
      standInIs({ action: { in: FAILED_GENERATION_KEYS } }),
      ...(brandIds
        ? [
            standInIs({
              OR: [{ brandId: null }, { brandId: { notIn: brandIds } }],
            }),
          ]
        : []),
      ...(userId
        ? [standInIs({ OR: [{ userId: null }, { userId: { not: userId } }] })]
        : []),
    ],
  };
}
