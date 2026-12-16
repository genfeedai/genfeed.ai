import type { Prisma } from '@genfeedai/prisma';

/**
 * A post's media is stored as ordered `PostIngredient` links (#6740): the
 * `position` is the slide order the user arranged, written from the order of
 * the `ingredients` id array. Every read orders by it, so a carousel publishes,
 * previews and edits in the order it was arranged.
 *
 * API consumers still see `post.ingredients` as an ordered array of media;
 * these helpers translate between that shape and the link rows. A legacy
 * `_post_ingredients` delete is compacted by the database bridge (#6862) to
 * this same 0..n-1 order. Legacy inserts and deletes serialize on
 * `pg_advisory_xact_lock(hashtext('post_ingredients:' || postId))` before
 * taking row locks.
 */

/** Slide order: the arranged position, with the link id as a stable tiebreak. */
export const POST_INGREDIENT_LINK_ORDER = [
  { position: 'asc' },
  { id: 'asc' },
] as const satisfies Prisma.PostIngredientOrderByWithRelationInput[];

type IngredientSelection = NonNullable<
  Prisma.PostIngredientInclude['ingredient']
>;

/**
 * The `ingredientLinks` relation argument that loads a post's media in slide
 * order. `ingredient` narrows the loaded media (`{ select: { id: true } }`) and
 * `ingredientWhere` filters the links by their media.
 */
export function orderedPostIngredientLinks<
  const I extends IngredientSelection = true,
>(
  ingredient?: I,
  ingredientWhere?: Prisma.IngredientWhereInput,
): {
  include: { ingredient: I };
  orderBy: Prisma.PostIngredientOrderByWithRelationInput[];
  where?: Prisma.PostIngredientWhereInput;
} {
  return {
    include: { ingredient: (ingredient ?? true) as I },
    orderBy: [...POST_INGREDIENT_LINK_ORDER],
    ...(ingredientWhere ? { where: { ingredient: ingredientWhere } } : {}),
  };
}

/**
 * Which media a post write may name: live assets, plus deleted ones that the
 * edited posts already use. Deleting a Library asset leaves it on those posts,
 * so saving one again keeps it, and no other post can pick it up. The caller
 * still filters by id and organization.
 */
export function attachableMediaWhere(
  organizationId: string,
  editedPosts?: Prisma.PostWhereInput,
): Prisma.IngredientWhereInput {
  if (!editedPosts) return { isDeleted: false };
  return {
    OR: [
      { isDeleted: false },
      {
        postLinks: {
          some: {
            organizationId,
            post: { ...editedPosts, isDeleted: false, organizationId },
          },
        },
      },
    ],
  };
}

/** Distinct ids in the order first given: a media item appears once per post. */
export function distinctIngredientIds(ids: readonly string[]): string[] {
  return [...new Set(ids.map((id) => String(id)))];
}

/**
 * Link rows for `ids`, positioned by their order in the array.
 *
 * A link carries no organization of its own in a nested write: it takes the
 * post's. Both of its keys are composite `(id, organizationId)`, so the
 * database refuses a link to media of another organization.
 */
export function postIngredientLinkRows(
  ids: readonly string[],
): Prisma.PostIngredientUncheckedCreateWithoutPostInput[] {
  return distinctIngredientIds(ids).map((ingredientId, position) => ({
    ingredientId,
    position,
  }));
}

/** Nested write that creates a new post's links in the order given. */
export function createPostIngredientLinks(ids: readonly string[]): {
  create: Prisma.PostIngredientUncheckedCreateWithoutPostInput[];
} {
  return { create: postIngredientLinkRows(ids) };
}

/**
 * Nested write that replaces a post's links with `ids`, in the order given.
 *
 * Prisma does not promise an order between the operations of one nested write,
 * so each is safe in any order: links that left the list are deleted, links
 * that stay get their new position, and links that are new are inserted with
 * `skipDuplicates` (a stayed link is never inserted twice, so a reorder cannot
 * trip the (post, ingredient) unique key).
 */
export function replacePostIngredientLinks(ids: readonly string[]): {
  createMany: {
    data: Prisma.PostIngredientCreateManyPostInput[];
    skipDuplicates: true;
  };
  deleteMany: Prisma.PostIngredientScalarWhereInput;
  updateMany: Prisma.PostIngredientUpdateManyWithWhereWithoutPostInput[];
} {
  const rows = postIngredientLinkRows(ids);
  return {
    createMany: { data: rows, skipDuplicates: true },
    deleteMany: {
      ingredientId: { notIn: rows.map((row) => row.ingredientId) },
    },
    updateMany: rows.map((row) => ({
      data: { position: row.position },
      where: { ingredientId: row.ingredientId },
    })),
  };
}

type IngredientLinkRow = { ingredient: unknown };

/**
 * A loaded post with its `ingredientLinks` replaced by the ordered
 * `ingredients`; a row type without links is unchanged.
 */
export type WithFlattenedIngredients<P> = P extends {
  ingredientLinks: infer L extends readonly IngredientLinkRow[];
}
  ? Omit<P, 'ingredientLinks'> & { ingredients: L[number]['ingredient'][] }
  : P;

type WithFlattenedPostTree<P> = P extends {
  children: infer C extends readonly object[];
}
  ? Omit<WithFlattenedIngredients<P>, 'children'> & {
      children: WithFlattenedIngredients<C[number]>[];
    }
  : WithFlattenedIngredients<P>;

/**
 * Replaces a loaded post's `ingredientLinks` with the ordered `ingredients`
 * array the API contract exposes. A row loaded without its links is returned
 * unchanged.
 */
export function flattenPostIngredients<P extends object>(
  post: P,
): WithFlattenedIngredients<P> {
  const { ingredientLinks, ...rest } = post as P & {
    ingredientLinks?: readonly Partial<IngredientLinkRow>[] | null;
  };
  if (!Array.isArray(ingredientLinks)) {
    return post as WithFlattenedIngredients<P>;
  }
  return {
    ...rest,
    ingredients: ingredientLinks
      .map((link) => link.ingredient)
      .filter((ingredient) => ingredient !== undefined && ingredient !== null),
  } as unknown as WithFlattenedIngredients<P>;
}

/** `flattenPostIngredients` for a post and each of its loaded child posts. */
export function flattenPostTreeIngredients<
  P extends { children: readonly object[] },
>(post: P): WithFlattenedPostTree<P> {
  return {
    ...flattenPostIngredients(post),
    children: post.children.map((child) => flattenPostIngredients(child)),
  } as unknown as WithFlattenedPostTree<P>;
}

/**
 * `flattenPostTreeIngredients` for a row of unknown shape: media are flattened
 * on the post and, when loaded, on each child post.
 */
export function flattenLoadedPostIngredients(document: unknown): unknown {
  if (document === null || typeof document !== 'object') {
    return document;
  }
  const flattened = flattenPostIngredients(document);
  const children = (flattened as { children?: unknown }).children;
  return Array.isArray(children)
    ? { ...flattened, children: children.map(flattenLoadedPostIngredients) }
    : flattened;
}

/** The media ids of a loaded post, in slide order. */
export function postIngredientIds(post: {
  ingredientLinks?: readonly { ingredientId: string }[] | null;
}): string[] {
  return (post.ingredientLinks ?? []).map((link) => link.ingredientId);
}
