import { scopedWhere } from '@api/tenancy/scoped-where';
import type { Prisma } from '@genfeedai/prisma';
import { traced } from '@libs/tracing/traced';
import { BadRequestException } from '@nestjs/common';

/**
 * The records a post can name by id: its media, tags and persona. Each must
 * belong to the organization that owns the post, so a request can never link a
 * record it does not own. The database refuses the same link for media
 * (`post_ingredients` references `(id, organizationId)` of both sides); this
 * check turns the refusal into a clear error before anything is written, and
 * covers tags and the persona, which the database does not scope.
 */
export type PostReferenceClient = {
  ingredient: Pick<Prisma.TransactionClient['ingredient'], 'findMany'>;
  persona: Pick<Prisma.TransactionClient['persona'], 'findFirst'>;
  tag: Pick<Prisma.TransactionClient['tag'], 'findMany'>;
};

export type PostReferenceIds = {
  ingredients?: readonly string[] | null;
  personaId?: string | null;
  tags?: readonly string[] | null;
};

const NOT_IN_ORGANIZATION = 'not found or does not belong to your organization';

function distinct(ids: readonly string[]): string[] {
  return [...new Set(ids.map((id) => String(id)))];
}

async function assertMediaInOrganization(
  client: PostReferenceClient,
  organizationId: string,
  ingredients: readonly string[],
): Promise<void> {
  const wanted = distinct(ingredients);
  if (wanted.length === 0) return;
  const found = await client.ingredient.findMany({
    select: { id: true },
    where: scopedWhere(organizationId, { id: { in: wanted } }),
  });
  const owned = new Set(found.map((row) => row.id));
  const missing = wanted.find((id) => !owned.has(id));
  if (missing !== undefined) {
    throw new BadRequestException(
      `Ingredient ${missing} ${NOT_IN_ORGANIZATION}`,
    );
  }
}

async function assertTagsInOrganization(
  client: PostReferenceClient,
  organizationId: string,
  tags: readonly string[],
): Promise<void> {
  const wanted = distinct(tags);
  if (wanted.length === 0) return;
  const found = await client.tag.findMany({
    select: { id: true },
    where: {
      id: { in: wanted },
      isDeleted: false,
      // Library tags: the organization's own, and the global ones no
      // organization or user owns.
      OR: [
        { organizationId },
        { brandId: null, organizationId: null, userId: null },
      ],
    },
  });
  const usable = new Set(found.map((row) => row.id));
  const missing = wanted.find((id) => !usable.has(id));
  if (missing !== undefined) {
    throw new BadRequestException(`Tag ${missing} ${NOT_IN_ORGANIZATION}`);
  }
}

async function assertPersonaInOrganization(
  client: PostReferenceClient,
  organizationId: string,
  personaId: string,
): Promise<void> {
  const persona = await client.persona.findFirst({
    select: { id: true },
    where: scopedWhere(organizationId, { id: personaId }),
  });
  if (!persona) {
    throw new BadRequestException(
      `Persona ${personaId} ${NOT_IN_ORGANIZATION}`,
    );
  }
}

/**
 * Rejects any media, tag or persona id that is not usable by `organizationId`.
 * An omitted field is not checked, so a patch that leaves it alone costs no
 * query.
 */
export const assertPostReferencesInOrganization = traced(
  'assertPostReferencesInOrganization',
  async (
    client: PostReferenceClient,
    organizationId: string,
    references: PostReferenceIds,
  ): Promise<void> => {
    if (references.ingredients?.length) {
      await assertMediaInOrganization(
        client,
        organizationId,
        references.ingredients,
      );
    }
    if (references.tags?.length) {
      await assertTagsInOrganization(client, organizationId, references.tags);
    }
    if (references.personaId) {
      await assertPersonaInOrganization(
        client,
        organizationId,
        references.personaId,
      );
    }
  },
);

/**
 * The same check for a post being created, which names its organization on the
 * input. A post that names no media, tag or persona is not checked.
 */
export const assertNewPostReferences = traced(
  'assertNewPostReferences',
  async (
    client: PostReferenceClient,
    post: PostReferenceIds & { organizationId?: string | null },
  ): Promise<void> => {
    if (!post.ingredients?.length && !post.tags?.length && !post.personaId) {
      return;
    }
    if (!post.organizationId) {
      throw new BadRequestException(
        'A post that links media, tags or a persona needs an organization id.',
      );
    }
    await assertPostReferencesInOrganization(client, post.organizationId, post);
  },
);
