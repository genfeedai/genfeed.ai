import { attachableMediaWhere } from '@api/collections/posts/services/post-ingredient-links.util';
import { scopedWhere } from '@api/tenancy/scoped-where';
import type { Prisma } from '@genfeedai/prisma';
import { traced } from '@libs/tracing/traced';
import { BadRequestException } from '@nestjs/common';

/**
 * The records a post can name by id: its media, tags, persona, brand,
 * publishing credential and content run. Each must
 * belong to the organization that owns the post, so a request can never link a
 * record it does not own. The database refuses the same link for media
 * (`post_ingredients` references `(id, organizationId)` of both sides); this
 * check turns the refusal into a clear error before anything is written, and
 * covers the tags, persona, brand, credential and content run, which the
 * database does not scope with a composite key.
 */
export type PostReferenceClient = {
  brand: Pick<Prisma.TransactionClient['brand'], 'findFirst'>;
  contentRun: Pick<Prisma.TransactionClient['contentRun'], 'findFirst'>;
  credential: Pick<
    Prisma.TransactionClient['credential'],
    'findFirst' | 'findMany'
  >;
  ingredient: Pick<Prisma.TransactionClient['ingredient'], 'findMany'>;
  persona: Pick<Prisma.TransactionClient['persona'], 'findFirst'>;
  tag: Pick<Prisma.TransactionClient['tag'], 'findMany'>;
};

export type PostReferenceIds = {
  brandId?: string | null;
  contentRunId?: string | null;
  credentialId?: string | null;
  ingredients?: readonly string[] | null;
  personaId?: string | null;
  tags?: readonly string[] | null;
};

const NOT_IN_ORGANIZATION = 'not found or does not belong to your organization';

function distinct(ids: readonly string[]): string[] {
  return [...new Set(ids.map((id) => String(id)))];
}

type PostMedia = { id: string; category: string | null }[];

async function assertMediaInOrganization(
  client: PostReferenceClient,
  organizationId: string,
  ingredients: readonly string[],
  editedPostId?: string,
): Promise<PostMedia> {
  const wanted = distinct(ingredients);
  if (wanted.length === 0) return [];
  // tenant-scope-ignore: filtered by organizationId below; only the edited post may keep media deleted from the Library since
  const found = await client.ingredient.findMany({
    select: { category: true, id: true },
    where: {
      ...attachableMediaWhere(
        organizationId,
        editedPostId ? { id: editedPostId } : undefined,
      ),
      id: { in: wanted },
      organizationId,
    },
  });
  const owned = new Map(found.map((row) => [row.id, row.category]));
  const missing = wanted.find((id) => !owned.has(id));
  if (missing !== undefined) {
    throw new BadRequestException(
      `Ingredient ${missing} ${NOT_IN_ORGANIZATION}`,
    );
  }
  return ingredients.map((id) => ({ id, category: owned.get(id) ?? null }));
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

function notInOrganization(label: string, id: string): BadRequestException {
  return new BadRequestException(`${label} ${id} ${NOT_IN_ORGANIZATION}`);
}

/**
 * Rejects any media, tag, persona, brand, credential or content run id that is not usable by `organizationId`.
 * An omitted field is not checked, so a patch that leaves it alone costs no
 * query. `editedPostId` names the post a patch edits, which may keep media that
 * was deleted from the Library after it was attached.
 */
export const assertPostReferencesInOrganization = traced(
  'assertPostReferencesInOrganization',
  async (
    client: PostReferenceClient,
    organizationId: string,
    references: PostReferenceIds,
    editedPostId?: string,
  ): Promise<PostMedia> => {
    const media = references.ingredients?.length
      ? await assertMediaInOrganization(
          client,
          organizationId,
          references.ingredients,
          editedPostId,
        )
      : [];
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
    if (references.brandId) {
      const brand = await client.brand.findFirst({
        select: { id: true },
        where: scopedWhere(organizationId, { id: references.brandId }),
      });
      if (!brand) throw notInOrganization('Brand', references.brandId);
    }
    if (references.credentialId) {
      const credential = await client.credential.findFirst({
        select: { id: true },
        // A credential publishes for one brand, so it must be the post's.
        where: scopedWhere(organizationId, {
          id: references.credentialId,
          ...(references.brandId ? { brandId: references.brandId } : {}),
        }),
      });
      if (!credential) {
        throw notInOrganization('Credential', references.credentialId);
      }
    }
    if (references.contentRunId) {
      const run = await client.contentRun.findFirst({
        select: { id: true },
        where: scopedWhere(organizationId, { id: references.contentRunId }),
      });
      if (!run) throw notInOrganization('Content run', references.contentRunId);
    }
    return media;
  },
);

/**
 * The same check for a post being created, which names its organization on the
 * input. A post that names no linked record is not checked.
 */
export const assertNewPostReferences = traced(
  'assertNewPostReferences',
  async (
    client: PostReferenceClient,
    post: PostReferenceIds & { organizationId?: string | null },
  ): Promise<PostMedia> => {
    if (
      !post.ingredients?.length &&
      !post.tags?.length &&
      !post.personaId &&
      !post.brandId &&
      !post.credentialId &&
      !post.contentRunId
    ) {
      return [];
    }
    if (!post.organizationId) {
      // Only media, tags and a persona are refused here. Without an
      // organization the post itself cannot be stored (the column is
      // required), and the write path names that error.
      if (post.ingredients?.length || post.tags?.length || post.personaId) {
        throw new BadRequestException(
          'A post that links media, tags or a persona needs an organization id.',
        );
      }
      return [];
    }
    return assertPostReferencesInOrganization(
      client,
      post.organizationId,
      post,
    );
  },
);
