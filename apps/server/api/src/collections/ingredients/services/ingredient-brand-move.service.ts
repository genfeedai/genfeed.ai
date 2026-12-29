import { findActorApiKey } from '@api/authorization/brand-access/actor-api-key.util';
import {
  type BrandAccessActor,
  BrandAccessService,
} from '@api/authorization/brand-access/brand-access.service';
import {
  type AssetManager,
  findManageableAssetIds,
} from '@api/collections/ingredients/utils/ingredient-manage-access.util';
import {
  isFolderKeptForTarget,
  isTagVisibleToTarget,
  LibraryAssetMoveRefusedError,
  type MovableFolder,
  type MovableTag,
  type MoveTarget,
} from '@api/collections/ingredients/utils/library-asset-move.util';
import { MembersService } from '@api/collections/members/services/members.service';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { scopedWhere } from '@api/tenancy/scoped-where';
import {
  IngredientStatus,
  MemberRole,
  WORKFLOW_NODE_CONTINUATION_ACTIVE_STATUSES,
} from '@genfeedai/contracts';
import { readApiKeyAllowedBrandIds } from '@genfeedai/contracts/constants';
import type {
  ILibraryAssetMoved,
  ILibraryAssetMoveRefusal,
  ILibraryAssetMoveResult,
  ILibraryAssetMoveTargetOrganization,
  ILibraryAssetMoveTargets,
  LibraryAssetMoveRefusalReason,
} from '@genfeedai/contracts/interfaces';
import { Prisma } from '@genfeedai/prisma';
import { LoggerService } from '@libs/logger/logger.service';
import { runAcrossBrands } from '@libs/prisma/brand-limit.context';
import { runWithTenantContext } from '@libs/prisma/tenant-context';
import { Traced } from '@libs/tracing/traced';
import { ForbiddenException, Injectable } from '@nestjs/common';

export interface MoveIngredientsToBrandParams {
  /** The caller, acting in the source organization. */
  actor: Omit<BrandAccessActor, 'organizationId'>;
  editor: AssetManager;
  ids: string[];
  /** The source organization: the request's own. */
  organizationId: string;
  targetBrandId: string;
}

interface MoveCandidate {
  /** The brand the caller reached the asset in; the move holds it to that. */
  brandId: string | null;
  folder: MovableFolder | null;
  folderId: string | null;
  id: string;
  personaId: string | null;
  promptId: string | null;
}

type MoveClient = Prisma.TransactionClient;

/**
 * Library assets moved to another brand, of this organization or of another
 * one the caller belongs to (#13016).
 *
 * The caller must be able to manage each asset (the bulk delete rule: its
 * creator or an organization admin)
 * and must reach the target brand through a live membership of its
 * organization. Each asset moves in its own transaction, so one refusal or
 * failure never holds back the rest, and every asset is reported.
 *
 * What moves with an asset: its metadata and lineage (they key on the asset
 * id), its scene read, captions, moderation, perception and text decisions.
 * A move to another organization gives the asset a copy of its prompt in the
 * target organization; the original prompt stays where it was, as other
 * assets or articles may share it.
 *
 * What does not: a folder the target brand cannot see is cleared, tags it
 * cannot see are unlinked (reported as `droppedTagIds`), and a move to another
 * organization clears the character attribution, as characters belong to one
 * organization. An asset in use by a post, character, brand, organization
 * setting, saved element or a running workflow is refused, never unlinked:
 * detaching it is the caller's call to make. Records that only point at the
 * asset (tracked links, clipper results, editor projects, spent credits) stay
 * in the source organization.
 *
 * A caller limited to some brands reaches assets inside that limit only. The
 * limit names brands of the source organization, so what follows the target or
 * hangs on an asset already reached is read across brands: the target itself
 * (held to the caller's access in its own organization), what uses the asset,
 * and the write, which is pinned to the brand the asset was reached in.
 */
@Traced()
@Injectable()
export class IngredientBrandMoveService {
  private readonly constructorName = this.constructor.name;

  constructor(
    private readonly prisma: PrismaService,
    private readonly brandAccess: BrandAccessService,
    private readonly members: MembersService,
    private readonly logger: LoggerService,
  ) {}

  /**
   * The brands the caller can move assets to: for each organization of their
   * live memberships, the brands their access reaches there, read in that
   * organization's own tenant context by the same rule a move asserts. An
   * organization the caller reaches no brand of is left out, and a caller who
   * cannot move assets out of the source organization gets none.
   */
  async listTargets(
    actor: BrandAccessActor,
  ): Promise<ILibraryAssetMoveTargets> {
    const isSourceEditor = await runWithTenantContext(
      { organizationId: actor.organizationId },
      () => this.isSourceEditor(actor.organizationId, actor.userId),
    );
    if (!isSourceEditor) {
      return { organizations: [] };
    }
    const memberships = await this.members.findActiveForUserAccess(
      actor.userId,
    );
    const organizationIds = [
      ...new Set(
        memberships
          .map((membership) => String(membership.organizationId ?? ''))
          .filter(Boolean),
      ),
    ];

    const organizations: ILibraryAssetMoveTargetOrganization[] = [];
    for (const organizationId of organizationIds) {
      const target = await runWithTenantContext({ organizationId }, () =>
        runAcrossBrands(() =>
          this.readTargetOrganization({ ...actor, organizationId }),
        ),
      );
      if (target && target.brands.length > 0) {
        organizations.push(target);
      }
    }
    return { organizations };
  }

  private async readTargetOrganization(
    actor: BrandAccessActor,
  ): Promise<ILibraryAssetMoveTargetOrganization | null> {
    const { organizationId } = actor;
    let where: Prisma.BrandWhereInput;
    try {
      where = await this.brandAccess.predicate(actor);
    } catch (error: unknown) {
      if (error instanceof ForbiddenException) {
        return null;
      }
      throw error;
    }
    const organization = await this.prisma.organization.findFirst({
      select: { id: true, label: true, slug: true },
      where: { id: organizationId, isDeleted: false },
    });
    if (!organization) {
      return null;
    }
    // sql-risk-audit: ignore unbounded-read -- one organization's own brands, bounded by its plan's brand count; a cap would hide move targets from the picker.
    const brands = await this.prisma.brand.findMany({
      orderBy: { label: 'asc' },
      select: { id: true, label: true },
      where: { AND: [where, { isDeleted: false, organizationId }] },
    });
    return {
      brands,
      id: organization.id,
      label: organization.label,
      slug: organization.slug,
    };
  }

  /** A media-write key can act for a mover without inheriting their admin rights. */
  private async isSourceEditor(
    organizationId: string,
    userId: string,
  ): Promise<boolean> {
    const role = await this.members.findMembershipRoleKey(organizationId, {
      userId,
      isActive: true,
      isDeleted: false,
      role: { is: { isDeleted: false } },
    });
    return (
      role === MemberRole.OWNER ||
      role === MemberRole.ADMIN ||
      role === MemberRole.CREATOR
    );
  }

  async moveToBrand(
    params: MoveIngredientsToBrandParams,
  ): Promise<ILibraryAssetMoveResult> {
    const sourceOrganizationId = params.organizationId;
    if (
      !(await this.isSourceEditor(sourceOrganizationId, params.actor.userId))
    ) {
      throw new ForbiddenException(
        'Library move requires an active source editor',
      );
    }
    const ids = [...new Set(params.ids)];
    const target = await runAcrossBrands(() => this.resolveTarget(params));
    const isCrossOrganization = target.organizationId !== sourceOrganizationId;

    const refused: ILibraryAssetMoveRefusal[] = [];
    const candidates = await this.readCandidates(
      sourceOrganizationId,
      ids,
      params.editor,
      target,
      refused,
      await this.isKeyLimitedToBrands(params),
    );

    const candidateIds = candidates.map((candidate) => candidate.id);
    const [blockers, tagsById] = await runAcrossBrands(() =>
      Promise.all([
        findMoveBlockers(this.prisma, sourceOrganizationId, candidateIds),
        this.readTags(sourceOrganizationId, candidateIds),
      ]),
    );

    const movedIds: string[] = [];
    const droppedTagIdsById = new Map<string, string[]>();
    for (const candidate of candidates) {
      const blocker = blockers.get(candidate.id);
      if (blocker) {
        refused.push({ id: candidate.id, reason: blocker });
        continue;
      }
      const droppedTagIds = (tagsById.get(candidate.id) ?? [])
        .filter((tag) => !isTagVisibleToTarget(tag, target))
        .map((tag) => tag.id);
      try {
        await runAcrossBrands(() =>
          this.moveOne(candidate, droppedTagIds, sourceOrganizationId, target),
        );
        movedIds.push(candidate.id);
        droppedTagIdsById.set(candidate.id, droppedTagIds);
      } catch (error: unknown) {
        if (error instanceof LibraryAssetMoveRefusedError) {
          refused.push({ id: candidate.id, reason: error.reason });
          continue;
        }
        this.logger.error(`${this.constructorName} asset move failed`, {
          error,
          ingredientId: candidate.id,
          sourceOrganizationId,
          targetOrganizationId: target.organizationId,
        });
        refused.push({ id: candidate.id, reason: 'move_failed' });
      }
    }

    const moved = await runAcrossBrands(() =>
      this.readBack(
        movedIds,
        target,
        droppedTagIdsById,
        isCrossOrganization,
        candidates,
      ),
    );

    this.logger.log(`${this.constructorName} moved assets`, {
      moved: moved.length,
      refused: refused.length,
      sourceOrganizationId,
      targetBrandId: target.brandId,
      targetOrganizationId: target.organizationId,
    });

    return {
      moved,
      refused,
      targetBrandId: target.brandId,
      targetOrganizationId: target.organizationId,
    };
  }

  /**
   * The target brand's organization, then the caller's access to the brand
   * there. Organization is a root model, so finding it through the brand
   * reads no row of another tenant; access is checked in the target
   * organization's own tenant context, as a request there would be.
   */
  private async resolveTarget(
    params: MoveIngredientsToBrandParams,
  ): Promise<MoveTarget> {
    const organization = await this.prisma.organization.findFirst({
      select: { id: true },
      where: {
        brands: { some: { id: params.targetBrandId, isDeleted: false } },
        isDeleted: false,
      },
    });
    if (!organization) {
      throw new NotFoundException('Brand', params.targetBrandId);
    }

    const target: MoveTarget = {
      brandId: params.targetBrandId,
      organizationId: organization.id,
    };
    await runWithTenantContext({ organizationId: target.organizationId }, () =>
      this.brandAccess.assert(
        { ...params.actor, organizationId: target.organizationId },
        target.brandId,
      ),
    );
    return target;
  }

  /**
   * Whether the caller is a key with a brand limit of its own. Such a key does
   * not reach assets that have no brand here: a move would take a shared asset
   * from every other brand. Read from the key, as the request's brands may be
   * those of the member behind an unlimited one.
   */
  private async isKeyLimitedToBrands({
    actor,
    organizationId,
  }: MoveIngredientsToBrandParams): Promise<boolean> {
    if (!actor.isApiKey) {
      return false;
    }
    const key = await findActorApiKey(this.prisma, {
      apiKeyId: actor.apiKeyId,
      organizationId,
      userId: actor.userId,
    });
    return !key || readApiKeyAllowedBrandIds(key.metadata) !== undefined;
  }

  private async readCandidates(
    sourceOrganizationId: string,
    ids: string[],
    editor: MoveIngredientsToBrandParams['editor'],
    target: MoveTarget,
    refused: ILibraryAssetMoveRefusal[],
    isBrandRequired: boolean,
  ): Promise<MoveCandidate[]> {
    const rows = await this.prisma.ingredient.findMany({
      select: {
        brandId: true,
        folder: {
          select: { brandId: true, isDeleted: true, organizationId: true },
        },
        folderId: true,
        id: true,
        personaId: true,
        promptId: true,
        scope: true,
        status: true,
        userId: true,
      },
      where: scopedWhere(sourceOrganizationId, {
        id: { in: ids },
        ...(isBrandRequired ? { brandId: { not: null } } : {}),
      }),
    });
    const manageableIds = await findManageableAssetIds(
      this.prisma,
      sourceOrganizationId,
      rows,
      editor,
    );
    const rowById = new Map(rows.map((row) => [row.id, row]));

    const candidates: MoveCandidate[] = [];
    for (const id of ids) {
      const row = rowById.get(id);
      const reason: LibraryAssetMoveRefusalReason | null = !row
        ? 'not_found'
        : !manageableIds.has(row.id)
          ? 'not_editable'
          : row.brandId === target.brandId &&
              sourceOrganizationId === target.organizationId
            ? 'already_in_brand'
            : row.status === IngredientStatus.PROCESSING
              ? 'in_progress'
              : null;
      if (!row || reason) {
        refused.push({ id, reason: reason ?? 'not_found' });
        continue;
      }
      candidates.push({
        brandId: row.brandId,
        folder: row.folder,
        folderId: row.folderId,
        id: row.id,
        personaId: row.personaId,
        promptId: row.promptId,
      });
    }
    return candidates;
  }

  /** Tags of any brand: one the target cannot see has to come off the asset. */
  private async readTags(
    organizationId: string,
    ids: string[],
  ): Promise<Map<string, MovableTag[]>> {
    const rows = await this.prisma.ingredient.findMany({
      select: {
        id: true,
        tags: {
          select: {
            brandId: true,
            id: true,
            isDeleted: true,
            organizationId: true,
            userId: true,
          },
        },
      },
      where: scopedWhere(organizationId, { id: { in: ids } }),
    });
    return new Map(rows.map((row) => [row.id, row.tags]));
  }

  private async moveOne(
    candidate: MoveCandidate,
    droppedTagIds: string[],
    sourceOrganizationId: string,
    target: MoveTarget,
  ): Promise<void> {
    const isCrossOrganization = target.organizationId !== sourceOrganizationId;
    const isFolderKept = isFolderKeptForTarget(candidate.folder, target);

    await this.prisma.$transaction(async (tx) => {
      // Rewrite the row inside the source organization first. The update
      // proves the asset is still a live asset of the source organization, in
      // the brand the caller reached it in, and holds its row lock until commit.
      await tx.ingredient.update({
        data: {
          ...(isCrossOrganization ? {} : { brandId: target.brandId }),
          ...(isFolderKept || candidate.folderId === null
            ? {}
            : { folderId: null }),
          ...(droppedTagIds.length > 0
            ? { tags: { disconnect: droppedTagIds.map((id) => ({ id })) } }
            : {}),
        },
        select: { id: true },
        where: scopedWhere(sourceOrganizationId, {
          brandId: candidate.brandId,
          id: candidate.id,
          status: { not: IngredientStatus.PROCESSING },
        }),
      });

      // Re-read the blockers under that lock: a post or character may have
      // started using the asset since the batch check.
      const blocker = (
        await findMoveBlockers(tx, sourceOrganizationId, [candidate.id])
      ).get(candidate.id);
      if (blocker) {
        throw new LibraryAssetMoveRefusedError(blocker);
      }

      if (!isCrossOrganization) {
        return;
      }

      const prompt = candidate.promptId
        ? await tx.prompt.findFirst({
            where: {
              id: candidate.promptId,
              isDeleted: false,
              OR: [
                { organizationId: sourceOrganizationId },
                { organizationId: null },
              ],
            },
          })
        : null;

      await runWithTenantContext(
        { organizationId: target.organizationId },
        async () => {
          const promptId = prompt
            ? await copyPromptToTarget(tx, prompt, candidate.id, target)
            : null;

          // The organization changes here, so this write runs in the target
          // tenant and can only name the source organization negatively. The
          // source-scoped update above already proved and locked this exact
          // row in this transaction, so `not` cannot reach any other row.
          const moved = await tx.ingredient.updateMany({
            data: {
              brandId: target.brandId,
              organizationId: target.organizationId,
              personaId: null,
              personaSlug: null,
              promptId,
            },
            where: {
              id: candidate.id,
              isDeleted: false,
              organizationId: { not: target.organizationId },
            },
          });
          if (moved.count !== 1) {
            throw new Error('The asset changed while it was being moved');
          }

          await moveOrganizationKeyedRows(
            tx,
            candidate.id,
            target.organizationId,
          );
        },
      );
    });
  }

  private async readBack(
    movedIds: string[],
    target: MoveTarget,
    droppedTagIdsById: Map<string, string[]>,
    isCrossOrganization: boolean,
    candidates: MoveCandidate[],
  ): Promise<ILibraryAssetMoved[]> {
    if (movedIds.length === 0) {
      return [];
    }
    // Awaited inside the callback: a Prisma query runs on its first `.then()`,
    // so a query handed back unawaited would run outside the target tenant.
    const rows = await runWithTenantContext(
      { organizationId: target.organizationId },
      async () =>
        await this.prisma.ingredient.findMany({
          select: {
            brandId: true,
            folderId: true,
            id: true,
            organizationId: true,
          },
          where: scopedWhere(target.organizationId, {
            brandId: target.brandId,
            id: { in: movedIds },
          }),
        }),
    );
    const rowById = new Map(rows.map((row) => [row.id, row]));
    const hadCharacter = new Set(
      candidates
        .filter((candidate) => candidate.personaId !== null)
        .map((candidate) => candidate.id),
    );

    const moved: ILibraryAssetMoved[] = [];
    for (const id of movedIds) {
      const row = rowById.get(id);
      if (!row?.brandId || !row.organizationId) {
        this.logger.error(
          `${this.constructorName} moved asset missing on read back`,
          { ingredientId: id, targetBrandId: target.brandId },
        );
        continue;
      }
      moved.push({
        brandId: row.brandId,
        droppedTagIds: droppedTagIdsById.get(id) ?? [],
        folderId: row.folderId,
        id,
        isCharacterCleared: isCrossOrganization && hadCharacter.has(id),
        organizationId: row.organizationId,
      });
    }
    return moved;
  }
}

/**
 * Why each asset cannot move yet, read in the source organization. A post,
 * character, brand, organization setting or saved element that uses the
 * asset would lose it or point into another brand, and an open workflow
 * continuation would write it back where it was.
 */
async function findMoveBlockers(
  client: MoveClient,
  organizationId: string,
  ids: string[],
): Promise<Map<string, LibraryAssetMoveRefusalReason>> {
  const blockers = new Map<string, LibraryAssetMoveRefusalReason>();
  if (ids.length === 0) {
    return blockers;
  }
  const inIds = { in: ids };
  const [
    continuations,
    postLinks,
    postEntities,
    characterReferences,
    characters,
    brands,
    settings,
    elementReferences,
  ] = await Promise.all([
    client.workflowNodeContinuation.findMany({
      select: { ingredientId: true },
      where: {
        ingredientId: inIds,
        organizationId,
        status: { in: [...WORKFLOW_NODE_CONTINUATION_ACTIVE_STATUSES] },
      },
    }),
    client.postIngredient.findMany({
      select: { ingredientId: true },
      where: { ingredientId: inIds, organizationId },
    }),
    client.post.findMany({
      select: { entityIngredientId: true },
      where: scopedWhere(organizationId, { entityIngredientId: inIds }),
    }),
    client.personaReference.findMany({
      select: { ingredientId: true },
      where: { ingredientId: inIds, organizationId },
    }),
    client.persona.findMany({
      select: { avatarIngredientId: true, voiceIngredientId: true },
      where: scopedWhere(organizationId, {
        OR: [{ avatarIngredientId: inIds }, { voiceIngredientId: inIds }],
      }),
    }),
    client.brand.findMany({
      select: { musicIngredientId: true, voiceIngredientId: true },
      where: scopedWhere(organizationId, {
        OR: [{ musicIngredientId: inIds }, { voiceIngredientId: inIds }],
      }),
    }),
    client.organizationSetting.findMany({
      select: { defaultAvatarIngredientId: true },
      where: { defaultAvatarIngredientId: inIds, organizationId },
    }),
    client.libraryElementReference.findMany({
      select: { ingredientId: true },
      where: { ingredientId: inIds, organizationId },
    }),
  ]);

  // Later entries win: the order below is least to most specific.
  const mark = (
    reason: LibraryAssetMoveRefusalReason,
    assetIds: Array<string | null>,
  ): void => {
    for (const id of assetIds) {
      if (id && ids.includes(id)) {
        blockers.set(id, reason);
      }
    }
  };
  mark(
    'used_by_library_element',
    elementReferences.map((row) => row.ingredientId),
  );
  mark('used_by_brand', [
    ...brands.flatMap((row) => [row.musicIngredientId, row.voiceIngredientId]),
    ...settings.map((row) => row.defaultAvatarIngredientId),
  ]);
  mark('used_by_character', [
    ...characterReferences.map((row) => row.ingredientId),
    ...characters.flatMap((row) => [
      row.avatarIngredientId,
      row.voiceIngredientId,
    ]),
  ]);
  mark('used_by_post', [
    ...postLinks.map((row) => row.ingredientId),
    ...postEntities.map((row) => row.entityIngredientId),
  ]);
  mark(
    'in_progress',
    continuations.map((row) => row.ingredientId),
  );
  return blockers;
}

type MovablePrompt = NonNullable<
  Awaited<ReturnType<MoveClient['prompt']['findFirst']>>
>;

/**
 * The prompt the moved asset keeps, copied into the target brand. The source
 * keeps its own prompt: other assets, articles or metadata may still use it.
 */
async function copyPromptToTarget(
  tx: MoveClient,
  prompt: MovablePrompt,
  ingredientId: string,
  target: MoveTarget,
): Promise<string> {
  const {
    articleId: _articleId,
    brandId: _brandId,
    createdAt: _createdAt,
    id: _id,
    ingredientId: _ingredientId,
    organizationId: _organizationId,
    structuredSlots,
    updatedAt: _updatedAt,
    ...fields
  } = prompt;
  const copy = await tx.prompt.create({
    data: {
      ...fields,
      brandId: target.brandId,
      ingredientId,
      organizationId: target.organizationId,
      structuredSlots: structuredSlots ?? Prisma.DbNull,
    },
    select: { id: true },
  });
  return copy.id;
}

/**
 * Rows that describe the asset and are keyed to its organization follow it,
 * trashed ones too, so nothing about the asset stays behind in the
 * organization that gave it up. Runs in the target tenant, after the asset
 * row itself was proved and locked in the source one.
 */
async function moveOrganizationKeyedRows(
  tx: MoveClient,
  ingredientId: string,
  targetOrganizationId: string,
): Promise<void> {
  const data = { organizationId: targetOrganizationId };
  // Live and trashed rows alike. Each `where` stays inline so its tenant
  // guard is visible at the write.
  const anyDeletion = [{ isDeleted: false }, { isDeleted: true }];
  await tx.caption.updateMany({
    data,
    where: {
      ingredientId,
      OR: anyDeletion,
      organizationId: { not: targetOrganizationId },
    },
  });
  await tx.mediaModeration.updateMany({
    data,
    where: {
      ingredientId,
      OR: anyDeletion,
      organizationId: { not: targetOrganizationId },
    },
  });
  await tx.mediaPerception.updateMany({
    data,
    where: {
      ingredientId,
      OR: anyDeletion,
      organizationId: { not: targetOrganizationId },
    },
  });
  await tx.mediaTextDecision.updateMany({
    data,
    where: {
      ingredientId,
      OR: anyDeletion,
      organizationId: { not: targetOrganizationId },
    },
  });
}
