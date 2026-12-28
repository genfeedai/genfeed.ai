import {
  type CharacterMergeScope,
  MERGE_PERSONA_SELECT,
  type MergePersonaRow,
} from '@api/collections/personas/services/character-lifecycle.types';
import { PersonaReferencesService } from '@api/collections/personas/services/persona-references.service';
import type { PersonaReferenceScope } from '@api/collections/personas/services/persona-references.types';
import { PersonasService } from '@api/collections/personas/services/personas.service';
import {
  brandAvailabilityWhere,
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
  PERSONA_REFERENCES_SELECT,
  planMergedReferenceIds,
} from '@api/collections/personas/utils/persona-references.util';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { ValidationException } from '@api/exceptions/validation.exception';
import { scopedWhere } from '@api/index';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { PersonaAvailabilityMode, PostStatus } from '@genfeedai/contracts';
import type {
  CharacterMergePreview,
  CharacterUsage,
  SimilarCharacter,
} from '@genfeedai/contracts/interfaces';
import {
  type CharacterName,
  isSimilarCharacter,
} from '@genfeedai/helpers/content/similar-character.util';
import type { Prisma } from '@genfeedai/prisma';
import { LoggerService } from '@libs/logger/logger.service';
import { runSharedCharacterCheck } from '@libs/prisma/brand-limit.context';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

/** Characters of one brand compared with a new name. */
const MAX_COMPARED_CHARACTERS = 500;

function hasVoice(
  persona: Pick<MergePersonaRow, 'voiceExternalId' | 'voiceIngredientId'>,
): boolean {
  return Boolean(persona.voiceIngredientId || persona.voiceExternalId);
}

/** One person, one character: what uses it, look-alikes, and merging two. */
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

  /** Characters the brand can use that read like the given name. */
  async findSimilar(
    params: Omit<PersonaReferenceScope, 'personaId'> & { name: CharacterName },
  ): Promise<SimilarCharacter[]> {
    if (!params.brandId) {
      return [];
    }
    const rows = await this.prisma.persona.findMany({
      orderBy: { createdAt: 'asc' },
      select: {
        availabilityMode: true,
        availableBrandIds: true,
        avatarIngredientId: true,
        brandId: true,
        handle: true,
        id: true,
        label: true,
        references: PERSONA_REFERENCES_SELECT,
        userId: true,
      },
      take: MAX_COMPARED_CHARACTERS,
      where: scopedWhere(params.organizationId, {
        AND: [brandAvailabilityWhere(params.brandId)],
      }),
    });
    const similar = rows.filter((row) => isSimilarCharacter(row, params.name));
    const mayEditShared =
      similar.some(hasSharedAvailability) &&
      (await this.mayManageSharing(params));
    return similar.map((row) => ({
      canAddPictures: hasSharedAvailability(row)
        ? mayEditShared
        : row.userId === params.actor.userId ||
          params.actor.isSuperAdmin === true,
      handle: row.handle,
      id: row.id,
      label: row.label,
      referenceIngredientIds: orderedReferenceIdsFromRow(row),
    }));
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
      referenceIngredientIds: referenceIds,
      usage: await this.countUsage(params.organizationId, duplicate.id),
    };
  }

  /**
   * Merges a duplicate into the kept character: pictures after its own, then
   * everything made with the duplicate, its posts, trainings, accounts, tags
   * and members. The kept character reaches every brand the duplicate did, and
   * the duplicate's id and handle lead to it from then on. All or nothing.
   */
  async merge(params: CharacterMergeScope): Promise<void> {
    const { organizationId } = params;
    // Decides access under the caller's own brand limit.
    await this.readMergePair(params);
    // The records that move may be in a brand the caller does not list; the
    // access check above and the re-check below cover both characters.
    await runSharedCharacterCheck(() =>
      withPersonaHandleLocks<Prisma.TransactionClient, void>(
        this.prisma,
        [organizationId],
        async (tx) => {
          const { duplicate, kept } = await this.readMergePair(params, tx);
          await this.references.appendFromDuplicate(tx, {
            duplicateId: duplicate.id,
            keptId: kept.id,
            organizationId,
          });
          await this.moveRecords(tx, organizationId, kept.id, duplicate.id);
          // Before the kept character's reach grows: the duplicate's handle
          // must be free by then.
          await this.retireDuplicate(tx, params, duplicate);
          await this.updateKept(tx, params, kept, duplicate);
        },
      ),
    );
    this.logger.log('Character merged into another', {
      actorUserId: params.actor.userId,
      duplicateId: params.duplicateId,
      organizationId,
      personaId: params.personaId,
    });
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

  /** Counts and names only, so another brand's records are never returned. */
  private countUsage(
    organizationId: string,
    personaId: string,
  ): Promise<CharacterUsage> {
    const where = scopedWhere(organizationId, { personaId });
    return runSharedCharacterCheck(async () => {
      const [
        persona,
        mediaCount,
        postCount,
        scheduledPostCount,
        trainingCount,
      ] = await Promise.all([
        this.prisma.persona.findFirst({
          select: {
            ...MERGE_PERSONA_SELECT,
            _count: { select: { credentials: true } },
            grants: {
              select: { recipientOrganization: { select: { label: true } } },
              where: { ownerOrganizationId: organizationId, revokedAt: null },
            },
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
        mediaCount,
        pictureCount: orderedReferenceIdsFromRow(persona).length,
        postCount,
        scheduledPostCount,
        trainingCount,
      };
    });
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
    // What was merged into the duplicate before now leads to the kept one.
    const earlier = await tx.persona.findMany({
      select: { config: true, id: true },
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
        config: {
          ...readPersonaConfig(duplicate.config),
          ...readPersonaConfig(kept.config),
        } as Prisma.InputJsonObject,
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
