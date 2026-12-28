import {
  type CharacterMergeScope,
  MERGE_PERSONA_SELECT,
  type MergePersonaRow,
} from '@api/collections/personas/services/character-lifecycle.types';
import { PersonaReferencesService } from '@api/collections/personas/services/persona-references.service';
import type { PersonaReferenceScope } from '@api/collections/personas/services/persona-references.types';
import { PersonasService } from '@api/collections/personas/services/personas.service';
import {
  isLinkedInOtherBrands,
  reachesOtherBrands,
} from '@api/collections/personas/utils/character-other-brands.util';
import {
  hasSharedAvailability,
  isPersonaAvailableToBrand,
  resolvePersonaBrandIds,
} from '@api/collections/personas/utils/persona-availability.util';
import {
  assertOwningBrandLive,
  withPersonaHandleLocks,
} from '@api/collections/personas/utils/persona-handle-lock.util';
import {
  MERGED_INTO_KEY,
  mergedAvailability,
  readPersonaConfig,
} from '@api/collections/personas/utils/persona-merge.util';
import {
  orderedReferenceIdsFromRow,
  planMergedReferenceIds,
} from '@api/collections/personas/utils/persona-references.util';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { ValidationException } from '@api/exceptions/validation.exception';
import { scopedWhere } from '@api/index';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { PersonaAvailabilityMode, PostStatus } from '@genfeedai/contracts';
import type {
  CharacterMergePreview,
  CharacterReferenceItem,
  CharacterUsage,
} from '@genfeedai/contracts/interfaces';
import type { Prisma } from '@genfeedai/prisma';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { ForbiddenException, Injectable } from '@nestjs/common';

/** Earlier merges redirected per read; reads repeat until none are left. */
const EARLIER_MERGES_PER_READ = 100;

function hasVoice(
  persona: Pick<MergePersonaRow, 'voiceExternalId' | 'voiceIngredientId'>,
): boolean {
  return Boolean(persona.voiceIngredientId || persona.voiceExternalId);
}

function liveGrantsSelect(ownerOrganizationId: string) {
  return {
    select: { recipientOrganization: { select: { label: true } } },
    where: { ownerOrganizationId, revokedAt: null },
  };
}

/** One person, one character: what uses it, and merging two. */
@Traced()
@Injectable()
export class CharacterLifecycleService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly logger: LoggerService,
    private readonly personas: PersonasService,
    private readonly references: PersonaReferencesService,
  ) {}

  /** What a character is used by, for somebody who may delete it. */
  async getUsage(params: PersonaReferenceScope): Promise<CharacterUsage> {
    await this.references.assertManageable(params);
    return this.countUsage(params.organizationId, params.personaId);
  }

  async previewMerge(
    params: CharacterMergeScope,
  ): Promise<CharacterMergePreview> {
    const { duplicate, kept } = await this.readMergePair(params);
    const { leftOutIds, referenceIds } = planMergedReferenceIds(
      kept,
      duplicate,
    );
    return {
      addedBrandNames: await this.findAddedBrandNames(
        params.organizationId,
        kept,
        duplicate,
      ),
      isAutopilotStopping:
        duplicate.isAutopilotEnabled && !kept.isAutopilotEnabled,
      isVoiceMoving: hasVoice(duplicate) && !hasVoice(kept),
      leftOutIngredientIds: leftOutIds,
      organizationNamesGainingPictures:
        referenceIds.length > orderedReferenceIdsFromRow(kept).length
          ? await this.findGrantedOrganizationNames(
              params.organizationId,
              kept.id,
            )
          : [],
      referenceIngredientIds: referenceIds,
      usage: await this.countUsage(params.organizationId, duplicate.id),
    };
  }

  /**
   * Merges a duplicate into the kept character: pictures after its own, then
   * everything made with the duplicate, its posts, trainings, accounts, tags
   * and members, all of it in brands the caller can open. The kept character
   * reaches every brand the duplicate did, and the duplicate's id and handle
   * lead to it from then on. All or nothing. Returns the kept character's
   * pictures in their new order.
   */
  async merge(params: CharacterMergeScope): Promise<CharacterReferenceItem[]> {
    const { organizationId } = params;
    const pictures = await withPersonaHandleLocks<
      Prisma.TransactionClient,
      CharacterReferenceItem[]
    >(this.prisma, [organizationId], async (tx) => {
      const { duplicate, kept } = await this.readMergePair(params, tx);
      await this.assertWithinCallerBrands(tx, organizationId, kept, duplicate);
      const merged = await this.references.appendFromDuplicate(tx, {
        duplicateId: duplicate.id,
        keptId: kept.id,
        organizationId,
      });
      await this.moveRecords(tx, organizationId, kept.id, duplicate.id);
      // Before the kept character's reach grows: the duplicate's handle
      // must be free by then.
      await this.retireDuplicate(tx, params, duplicate);
      await this.updateKept(tx, params, kept, duplicate);
      return merged;
    });
    this.logger.log('Character merged into another', {
      actorUserId: params.actor.userId,
      duplicateId: params.duplicateId,
      organizationId,
      personaId: params.personaId,
    });
    return pictures;
  }

  /** The organizations that were given the character, by name. */
  private async findGrantedOrganizationNames(
    organizationId: string,
    personaId: string,
  ): Promise<string[]> {
    const persona = await this.prisma.persona.findFirst({
      select: { grants: liveGrantsSelect(organizationId) },
      where: scopedWhere(organizationId, { id: personaId }),
    });
    return (persona?.grants ?? []).map(
      ({ recipientOrganization }) => recipientOrganization.label,
    );
  }

  /**
   * Both characters, when the caller may edit both. Not-found otherwise, the
   * same as each character's own edit. An owner or admin may merge two of
   * their characters that no single brand can use together.
   */
  private async readMergePair(
    params: CharacterMergeScope,
    client: Pick<
      Prisma.TransactionClient,
      'brand' | 'persona' | 'personaGrant'
    > = this.prisma,
  ): Promise<{ duplicate: MergePersonaRow; kept: MergePersonaRow }> {
    const { duplicateId, organizationId, personaId } = params;
    if (duplicateId === personaId) {
      throw new ValidationException(
        'Choose two different characters to merge',
        'duplicateId',
        duplicateId,
      );
    }
    const brand = params.brandId
      ? await client.brand.findFirst({
          select: { id: true },
          where: scopedWhere(organizationId, { id: params.brandId }),
        })
      : null;
    const rows = await client.persona.findMany({
      select: MERGE_PERSONA_SELECT,
      where: scopedWhere(organizationId, {
        id: { in: [personaId, duplicateId] },
      }),
    });
    const isSharingManager = await this.mayManageSharing(params);
    const read = (id: string): MergePersonaRow => {
      const row = rows.find((candidate) => candidate.id === id);
      const isReachable =
        row &&
        brand &&
        (isPersonaAvailableToBrand(row, brand.id) || isSharingManager);
      const isEditable =
        row &&
        (hasSharedAvailability(row) ||
          row.userId === params.actor.userId ||
          params.actor.isSuperAdmin === true);
      if (!row || !isReachable || !isEditable) {
        throw new NotFoundException('Persona', id);
      }
      return row;
    };
    const kept = read(personaId);
    const duplicate = read(duplicateId);
    if (
      hasSharedAvailability(kept) ||
      hasSharedAvailability(duplicate) ||
      kept.brandId !== duplicate.brandId
    ) {
      await this.personas.assertCanManageSharing({
        apiKeyContext: params.actor.apiKeyContext,
        isSuperAdmin: params.actor.isSuperAdmin,
        organizationId,
        userId: params.actor.userId,
      });
    }
    if (!kept.brandId) {
      throw new ValidationException(
        'Keep a character that belongs to a brand',
        'personaId',
        personaId,
      );
    }
    // Another organization was given this one character. Moving that to the
    // kept one would show it pictures nobody chose to share.
    const grant = await client.personaGrant.findFirst({
      select: { recipientOrganization: { select: { label: true } } },
      where: {
        ownerOrganizationId: organizationId,
        personaId: duplicateId,
        revokedAt: null,
      },
    });
    if (grant) {
      throw new ValidationException(
        `${duplicate.label} is shared with ${grant.recipientOrganization.label}. Keep ${duplicate.label} and merge the other character into it, or stop sharing it first`,
        'duplicateId',
        duplicateId,
      );
    }
    return { duplicate, kept };
  }

  private mayManageSharing(
    params: Pick<PersonaReferenceScope, 'actor' | 'organizationId'>,
  ): Promise<boolean> {
    return params.actor.isSuperAdmin
      ? Promise.resolve(true)
      : this.personas.isOrganizationOwnerOrAdmin({
          apiKeyContext: params.actor.apiKeyContext,
          organizationId: params.organizationId,
          userId: params.actor.userId,
        });
  }

  /**
   * A merge changes only records in brands the caller can open. When some are
   * elsewhere, somebody who can open every brand has to do it.
   */
  private async assertWithinCallerBrands(
    tx: Prisma.TransactionClient,
    organizationId: string,
    kept: MergePersonaRow,
    duplicate: MergePersonaRow,
  ): Promise<void> {
    if (
      (await reachesOtherBrands(tx, organizationId, kept)) ||
      (await reachesOtherBrands(tx, organizationId, duplicate)) ||
      (await isLinkedInOtherBrands(tx, organizationId, duplicate.id))
    ) {
      throw new ForbiddenException({
        detail:
          "This character is also used in brands you can't open. An organization owner or admin has to merge it",
        title: 'Forbidden',
      });
    }
  }

  /** Counts what is in brands the caller can open, and says if there is more. */
  private async countUsage(
    organizationId: string,
    personaId: string,
  ): Promise<CharacterUsage> {
    const where = scopedWhere(organizationId, { personaId });
    const [
      persona,
      mediaCount,
      postCount,
      scheduledPostCount,
      trainingCount,
      isLinkedElsewhere,
    ] = await Promise.all([
      this.prisma.persona.findFirst({
        select: {
          ...MERGE_PERSONA_SELECT,
          // Removing an account keeps its link to the character.
          _count: {
            select: {
              credentials: { where: { isDeleted: false, organizationId } },
            },
          },
          grants: liveGrantsSelect(organizationId),
        },
        where: scopedWhere(organizationId, { id: personaId }),
      }),
      this.prisma.ingredient.count({ where }),
      this.prisma.post.count({ where }),
      this.prisma.post.count({
        where: scopedWhere(organizationId, {
          personaId,
          status: PostStatus.SCHEDULED,
        }),
      }),
      this.prisma.training.count({ where }),
      isLinkedInOtherBrands(this.prisma, organizationId, personaId),
    ]);
    if (!persona) {
      throw new NotFoundException('Persona', personaId);
    }
    return {
      connectedAccountCount: persona._count.credentials,
      grantedOrganizationNames: persona.grants.map(
        ({ recipientOrganization }) => recipientOrganization.label,
      ),
      hasVoice: hasVoice(persona),
      isAutopilotEnabled: persona.isAutopilotEnabled,
      isUsedInOtherBrands:
        isLinkedElsewhere ||
        (await reachesOtherBrands(this.prisma, organizationId, persona)),
      mediaCount,
      pictureCount: orderedReferenceIdsFromRow(persona).length,
      postCount,
      scheduledPostCount,
      trainingCount,
    };
  }

  private async findAddedBrandNames(
    organizationId: string,
    kept: MergePersonaRow,
    duplicate: MergePersonaRow,
  ): Promise<string[] | null> {
    const next = mergedAvailability(kept, duplicate);
    if (next.availabilityMode === PersonaAvailabilityMode.ALL_BRANDS) {
      return kept.availabilityMode === PersonaAvailabilityMode.ALL_BRANDS
        ? []
        : null;
    }
    const current = resolvePersonaBrandIds(kept, []);
    const added = resolvePersonaBrandIds(
      { ...next, brandId: kept.brandId },
      [],
    ).filter((brandId) => !current.includes(brandId));
    if (added.length === 0) {
      return [];
    }
    const brands = await this.prisma.brand.findMany({
      orderBy: { label: 'asc' },
      select: { label: true },
      take: added.length,
      where: scopedWhere(organizationId, { id: { in: added } }),
    });
    return brands.map((brand) => brand.label);
  }

  private async moveRecords(
    tx: Prisma.TransactionClient,
    organizationId: string,
    keptId: string,
    duplicateId: string,
  ): Promise<void> {
    const data = { personaId: keptId };
    // Records in the trash move as well, so restoring one finds the person.
    for (const isDeleted of [false, true]) {
      const from = { isDeleted, personaId: duplicateId };
      await tx.ingredient.updateMany({
        data,
        where: scopedWhere(organizationId, from),
      });
      await tx.post.updateMany({
        data,
        where: scopedWhere(organizationId, from),
      });
      await tx.training.updateMany({
        data,
        where: scopedWhere(organizationId, from),
      });
    }
  }

  /** Deletes the duplicate and leaves its id and handle leading to the kept one. */
  private async retireDuplicate(
    tx: Prisma.TransactionClient,
    params: CharacterMergeScope,
    duplicate: MergePersonaRow,
  ): Promise<void> {
    const { organizationId, personaId } = params;
    await tx.persona.update({
      data: {
        config: {
          ...readPersonaConfig(duplicate.config),
          [MERGED_INTO_KEY]: personaId,
        } as Prisma.InputJsonObject,
        isAutopilotEnabled: false,
        isDeleted: true,
      },
      where: scopedWhere(organizationId, { id: duplicate.id }),
    });
    // What was merged into the duplicate before now leads to the kept one. A
    // moved row no longer matches, so each read returns the next ones.
    let earlier: { config: unknown; id: string }[];
    do {
      earlier = await tx.persona.findMany({
        select: { config: true, id: true },
        take: EARLIER_MERGES_PER_READ,
        where: scopedWhere(organizationId, {
          config: { equals: duplicate.id, path: [MERGED_INTO_KEY] },
          isDeleted: true,
        }),
      });
      for (const row of earlier) {
        await tx.persona.update({
          data: {
            config: {
              ...readPersonaConfig(row.config),
              [MERGED_INTO_KEY]: personaId,
            } as Prisma.InputJsonObject,
          },
          where: scopedWhere(organizationId, { id: row.id, isDeleted: true }),
        });
      }
    } while (earlier.length === EARLIER_MERGES_PER_READ);
  }

  /** Name, handle and own details stay; only gaps are filled. */
  private async updateKept(
    tx: Prisma.TransactionClient,
    params: CharacterMergeScope,
    kept: MergePersonaRow,
    duplicate: MergePersonaRow,
  ): Promise<void> {
    const { organizationId } = params;
    const next = mergedAvailability(kept, duplicate);
    const isReachChanging =
      next.availabilityMode !== kept.availabilityMode ||
      next.availableBrandIds.length !== kept.availableBrandIds.length;
    if (isReachChanging) {
      await assertOwningBrandLive(tx, kept.brandId, organizationId);
      await this.personas.assertNoHandleCollision({
        availability: next,
        client: tx,
        excludePersonaId: kept.id,
        handle: kept.handle,
        organizationId,
        owningBrandId: kept.brandId,
      });
    }
    const relations = await tx.persona.findFirst({
      select: {
        assignedMembers: { select: { id: true } },
        credentials: { select: { id: true } },
        tags: { select: { id: true } },
      },
      where: scopedWhere(organizationId, { id: duplicate.id, isDeleted: true }),
    });
    // Either one may have been merged before and restored. The character that
    // stays leads nowhere else.
    const { [MERGED_INTO_KEY]: _oldPointer, ...config } = {
      ...readPersonaConfig(duplicate.config),
      ...readPersonaConfig(kept.config),
    };
    await tx.persona.update({
      data: {
        ...next,
        ...(hasVoice(duplicate) && !hasVoice(kept)
          ? {
              voiceExternalId: duplicate.voiceExternalId,
              voiceIngredientId: duplicate.voiceIngredientId,
              voiceProvider: duplicate.voiceProvider,
            }
          : {}),
        assignedMembers: { connect: relations?.assignedMembers ?? [] },
        config: config as Prisma.InputJsonObject,
        credentials: { connect: relations?.credentials ?? [] },
        tags: { connect: relations?.tags ?? [] },
      },
      where: scopedWhere(organizationId, { id: kept.id }),
    });
    // An account linked to both would count two people for one account.
    await tx.persona.update({
      data: { credentials: { set: [] } },
      where: scopedWhere(organizationId, { id: duplicate.id, isDeleted: true }),
    });
    if (isReachChanging) {
      await tx.personaAvailabilityAudit.create({
        data: {
          actorUserId: params.actor.userId,
          newBrandIds: next.availableBrandIds,
          newMode: next.availabilityMode,
          organizationId,
          personaId: kept.id,
          previousBrandIds: kept.availableBrandIds,
          previousMode: kept.availabilityMode,
        },
      });
    }
  }
}
