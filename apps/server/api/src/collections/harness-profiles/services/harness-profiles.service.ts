import type { UpdateHarnessProfileDto } from '@api/collections/harness-profiles/dto/update-harness-profile.dto';
import type { UpsertHarnessProfileDto } from '@api/collections/harness-profiles/dto/upsert-harness-profile.dto';
import type { HarnessProfileDocument } from '@api/collections/harness-profiles/schemas/harness-profile.schema';
import { normalizeBrandRule } from '@api/collections/harness-profiles/utils/brand-rule-proposals.util';
import {
  mergeUnique,
  readAvoidFeedback,
  readGoodFeedback,
  readPositioning,
  readStringArray,
  readStringArrayRecord,
  readStringRecord,
} from '@api/collections/harness-profiles/utils/harness-profile-readers.util';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import type { ExpertHarnessDraft } from '@api/services/expert-path/utils/expert-harness-draft.util';
import {
  type HarnessPackSeed,
  mergeSeedIntoExistingExamples,
  packSeedToProfilePayload,
  reconcileSeedRules,
  seedRuleKey,
} from '@api/services/harness/harness-profile-seed.util';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { findOrThrow } from '@api/shared/utils/find-or-throw/find-or-throw.util';
import { readRecordOrEmpty as readRecord } from '@api/shared/utils/object/read-record-or-empty.util';
import { scopedWhere } from '@api/tenancy/scoped-where';
import type {
  HarnessProfileScope,
  HarnessProfileStatus,
  IExpertPositioningScore,
  IHarnessProfileExamples,
  IHarnessProfileRules,
  IHarnessProfileSeedRules,
  IHarnessProfileStructure,
  IHarnessProfileThesis,
  IHarnessProfileVoice,
} from '@genfeedai/contracts/interfaces';
import type { ContentHarnessContribution } from '@genfeedai/harness';
import {
  HarnessProfileRevisionSource,
  type Prisma,
  type HarnessProfile as PrismaHarnessProfile,
  type HarnessProfileRevision as PrismaHarnessProfileRevision,
  toPrismaJson,
} from '@genfeedai/prisma';
import { readString } from '@genfeedai/utils/data/extract.util';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

const HARNESS_PROFILE_TYPE = 'harness';
/** A brand holds a handful of profiles; this only bounds a runaway read. */
const MAX_PROFILES_PER_BRAND = 100;
/** The newest revisions shown in a profile's history. */
const MAX_REVISIONS_LISTED = 200;
/** Label of the profile created when a brand has none yet and a rule is accepted. */
const ACCEPTED_RULES_PROFILE_LABEL = 'Brand harness';

/**
 * Thesis keys owned by the Expert Path interview. Re-answering the interview
 * replaces them; every other thesis list is merged so operator edits survive.
 */
const EXPERT_OWNED_THESIS_KEYS = [
  'bigDomino',
  'newOpportunity',
  'notFor',
  'originStory',
  'transformation',
] as const;

/** Who or what is making a change; every change is recorded as a revision. */
export interface HarnessProfileChange {
  /** The user behind the change, when there is one. */
  actorUserId?: string;
  /** Names a system actor (workflow, review pipeline) when there is no user. */
  actorLabel?: string;
  source: HarnessProfileRevisionSource;
}

function expertPathChange(userId: string | undefined): HarnessProfileChange {
  return {
    actorLabel: 'expert-path',
    actorUserId: userId,
    source: HarnessProfileRevisionSource.EXPERT_PATH,
  };
}

function seedChange(userId: string | undefined): HarnessProfileChange {
  return {
    actorLabel: 'harness-pack-seed',
    actorUserId: userId,
    source: HarnessProfileRevisionSource.SEED,
  };
}

/** Fields of the profile that live in the `content` column, not in their own column. */
const COLUMN_FIELDS = [
  'brandId',
  'description',
  'isDefault',
  'label',
  'profileType',
  'scope',
  'status',
] as const;

/** Fields only the server writes; never accepted from the HTTP DTOs. */
export interface HarnessProfileServerFields {
  positioning?: IExpertPositioningScore;
  seedRules?: IHarnessProfileSeedRules;
}

/** The harness profile rows of a brand; callers add the tenant scope. */
export function harnessProfileBrandFilter(brandId: string) {
  return { brandId };
}

/** The brand's active profile: the active default, else any active one, else the newest. */
export function pickActiveHarnessProfile<
  TProfile extends { isDefault: boolean; status: HarnessProfileStatus },
>(profiles: readonly TProfile[]): TProfile | null {
  return (
    profiles.find(
      (profile) => profile.isDefault && profile.status === 'active',
    ) ??
    profiles.find((profile) => profile.status === 'active') ??
    profiles[0] ??
    null
  );
}

export interface HarnessProfileContributionResult {
  contribution: ContentHarnessContribution;
  profileId: string;
  /** The revision of the profile that shaped the contribution. */
  profileRevision: number;
}

@Traced()
@Injectable()
export class HarnessProfilesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly logger: LoggerService,
  ) {}

  async create(
    dto: UpsertHarnessProfileDto,
    organizationId: string,
    userId: string | undefined,
    serverFields: HarnessProfileServerFields = {},
    change: HarnessProfileChange = {
      actorUserId: userId,
      source: HarnessProfileRevisionSource.USER_EDIT,
    },
  ): Promise<HarnessProfileDocument> {
    // The brand key is a foreign key now: a brand id from another organization
    // must never be accepted from the caller.
    const brand = await this.prisma.brand.findFirst({
      select: { id: true },
      where: scopedWhere(organizationId, { id: dto.brandId }),
    });
    if (!brand) {
      throw new NotFoundException('Brand', dto.brandId);
    }

    const existingProfiles = await this.findForBrand(
      organizationId,
      dto.brandId,
    );
    const isDefault = dto.isDefault ?? existingProfiles.length === 0;
    const data = this.normalizePayload(dto, isDefault, serverFields);

    if (data.isDefault) {
      await this.unsetDefaultForBrand(
        organizationId,
        dto.brandId,
        undefined,
        change,
      );
    }

    const { columns, content } = this.splitPayload(data);
    const profile = await this.prisma.$transaction(async (tx) => {
      const created = await tx.harnessProfile.create({
        data: {
          ...columns,
          brandId: dto.brandId,
          content: toPrismaJson(content),
          createdById: userId,
          currentVersion: 1,
          isDeleted: false,
          organizationId,
        },
      });
      await this.recordRevision(tx, created, change);
      return created;
    });

    this.logger.log('Harness profile created', {
      brandId: dto.brandId,
      organizationId,
      profileId: profile.id,
    });

    return this.normalizeProfile(profile);
  }

  async findForBrand(
    organizationId: string,
    brandId: string,
    filters?: { isActive?: boolean },
  ): Promise<HarnessProfileDocument[]> {
    const profiles = await this.prisma.harnessProfile.findMany({
      orderBy: { updatedAt: 'desc' },
      take: MAX_PROFILES_PER_BRAND,
      where: scopedWhere(organizationId, harnessProfileBrandFilter(brandId)),
    });

    const normalized = profiles.map((profile) =>
      this.normalizeProfile(profile),
    );

    if (filters?.isActive === undefined) {
      return normalized;
    }

    return normalized.filter(
      (profile) => (profile.status === 'active') === filters.isActive,
    );
  }

  async getActiveForBrand(
    organizationId: string,
    brandId: string,
  ): Promise<HarnessProfileDocument | null> {
    return pickActiveHarnessProfile(
      await this.findForBrand(organizationId, brandId),
    );
  }

  async update(
    id: string,
    dto: UpdateHarnessProfileDto,
    organizationId: string,
    serverFields: HarnessProfileServerFields = {},
    change: HarnessProfileChange = {
      source: HarnessProfileRevisionSource.USER_EDIT,
    },
  ): Promise<HarnessProfileDocument> {
    const existing = await this.findOneRaw(id, organizationId);
    const existingProfile = this.normalizeProfile(existing);
    const brandId = existingProfile.brandId;
    if (!brandId) {
      throw new NotFoundException('Harness profile brand');
    }

    const data = this.normalizePayload(
      {
        ...existingProfile,
        ...dto,
        brandId,
        examples: {
          ...existingProfile.examples,
          ...dto.examples,
        },
        rules: {
          ...existingProfile.rules,
          ...dto.rules,
        },
        handles: {
          ...existingProfile.handles,
          ...dto.handles,
        },
        label: dto.label ?? existingProfile.label,
        scope: dto.scope ?? existingProfile.scope,
        structure: {
          ...existingProfile.structure,
          ...dto.structure,
        },
        thesis: {
          ...existingProfile.thesis,
          ...dto.thesis,
        },
        voice: {
          ...existingProfile.voice,
          ...dto.voice,
        },
      },
      dto.isDefault ?? existingProfile.isDefault,
      {
        positioning: serverFields.positioning ?? existingProfile.positioning,
        seedRules: serverFields.seedRules ?? existingProfile.seedRules,
      },
    );

    if (data.isDefault && data.brandId) {
      await this.unsetDefaultForBrand(organizationId, data.brandId, id, change);
    }

    const { columns, content } = this.splitPayload(data);
    const updated = await this.applyChange(
      organizationId,
      existing.id,
      { ...columns, content: toPrismaJson(content) },
      change,
    );

    return this.normalizeProfile(updated);
  }

  /**
   * Restores the profile to the content it had at an earlier revision. The
   * restore is itself a new revision (source ROLLBACK) so history only grows,
   * and the next generation reads the restored content.
   */
  async rollback(
    id: string,
    version: number,
    organizationId: string,
    userId?: string,
  ): Promise<HarnessProfileDocument> {
    const existing = await this.findOneRaw(id, organizationId);
    const target = await this.prisma.harnessProfileRevision.findFirst({
      where: scopedWhere(organizationId, {
        harnessProfileId: existing.id,
        version,
      }),
    });
    if (!target) {
      throw new NotFoundException('Harness profile revision', String(version));
    }

    const snapshot = readRecord(target.snapshot);
    const content = toPrismaJson(readRecord(snapshot.content));
    const isDefault = Boolean(snapshot.isDefault);
    const change: HarnessProfileChange = {
      actorUserId: userId,
      source: HarnessProfileRevisionSource.ROLLBACK,
    };
    if (isDefault) {
      await this.unsetDefaultForBrand(
        organizationId,
        existing.brandId,
        existing.id,
        change,
      );
    }

    const updated = await this.applyChange(
      organizationId,
      existing.id,
      {
        content,
        description: readString(snapshot.description) ?? null,
        isDefault,
        label: readString(snapshot.label) ?? existing.label,
        scope: this.readScope(snapshot.scope),
        status: this.readStatus(snapshot.status),
      },
      change,
      version,
    );

    this.logger.log('Harness profile rolled back', {
      organizationId,
      profileId: existing.id,
      restoredVersion: version,
      version: updated.currentVersion,
    });

    return this.normalizeProfile(updated);
  }

  /** The profile's history, newest first. */
  async listRevisions(
    id: string,
    organizationId: string,
  ): Promise<PrismaHarnessProfileRevision[]> {
    const existing = await this.findOneRaw(id, organizationId);
    return this.prisma.harnessProfileRevision.findMany({
      orderBy: { version: 'desc' },
      take: MAX_REVISIONS_LISTED,
      where: scopedWhere(organizationId, { harnessProfileId: existing.id }),
    });
  }

  /**
   * Saves rules the user accepted as lines of the brand's content rules
   * (`guardrails`), which every later generation reads. Rules already present,
   * ignoring case and punctuation, are skipped. A brand with no profile gets one.
   */
  async saveAcceptedRules(params: {
    brandId: string;
    organizationId: string;
    rules: readonly string[];
    userId?: string;
  }): Promise<{ added: string[]; profile: HarnessProfileDocument }> {
    const { brandId, organizationId } = params;
    const brand = await this.prisma.brand.findFirst({
      select: { id: true },
      where: scopedWhere(organizationId, { id: brandId }),
    });
    if (!brand) {
      throw new NotFoundException('Brand', brandId);
    }

    const profile =
      (await this.getActiveForBrand(organizationId, brandId)) ??
      (await this.create(
        {
          brandId,
          isDefault: true,
          label: ACCEPTED_RULES_PROFILE_LABEL,
          scope: 'brand',
          status: 'active',
        },
        organizationId,
        params.userId,
        {},
        {
          actorUserId: params.userId,
          source: HarnessProfileRevisionSource.RULE_PROPOSAL,
        },
      ));

    const known = new Set(profile.guardrails.map(normalizeBrandRule));
    const added: string[] = [];
    for (const rule of params.rules) {
      const text = rule.trim();
      const identity = normalizeBrandRule(text);
      if (!identity || known.has(identity)) continue;
      known.add(identity);
      added.push(text);
    }
    if (added.length === 0) {
      return { added, profile };
    }

    const updated = await this.update(
      profile.id,
      { guardrails: [...profile.guardrails, ...added] },
      organizationId,
      {},
      {
        actorUserId: params.userId,
        source: HarnessProfileRevisionSource.RULE_PROPOSAL,
      },
    );
    this.logger.log('Brand rules saved from accepted proposals', {
      addedCount: added.length,
      brandId,
      organizationId,
      profileId: updated.id,
    });
    return { added, profile: updated };
  }

  async remove(
    id: string,
    organizationId: string,
    userId?: string,
  ): Promise<void> {
    const existing = await this.findOneRaw(id, organizationId);
    await this.applyChange(
      organizationId,
      existing.id,
      { isDeleted: true },
      { actorUserId: userId, source: HarnessProfileRevisionSource.USER_EDIT },
    );
  }

  async buildContributionForBrand(
    organizationId: string,
    brandId: string,
  ): Promise<ContentHarnessContribution | null> {
    const resolved = await this.resolveContributionForBrand(
      organizationId,
      brandId,
    );
    return resolved?.contribution ?? null;
  }

  /**
   * Contribution plus the id of the profile it came from, so harness briefs
   * can record which profile shaped a generation.
   */
  async resolveContributionForBrand(
    organizationId: string,
    brandId: string,
  ): Promise<HarnessProfileContributionResult | null> {
    const profile = await this.getActiveForBrand(organizationId, brandId);

    if (!profile) {
      return null;
    }

    return {
      contribution: this.toContribution(profile),
      profileId: profile.id,
      profileRevision: profile.currentVersion ?? 1,
    };
  }

  /**
   * Create or merge the Expert Path positioning draft into the brand's
   * default harness profile. Mirrors `upsertSeedForBrand`: operator-set
   * scalars win, lists merge, and only the interview-owned thesis keys and
   * the positioning scorecard are replaced.
   */
  async upsertPositioningDraftForBrand(params: {
    draft: ExpertHarnessDraft;
    organizationId: string;
    userId: string;
  }): Promise<HarnessProfileDocument> {
    const { draft } = params;
    const existing = await this.getActiveForBrand(
      params.organizationId,
      draft.brandId,
    );

    if (!existing) {
      return this.create(
        {
          ...draft,
          thesis: { ...draft.thesis },
          voice: { ...draft.voice },
        },
        params.organizationId,
        params.userId,
        { positioning: draft.positioning },
        expertPathChange(params.userId),
      );
    }

    const thesis: Record<string, string[]> = {
      ...Object.fromEntries(
        Object.entries(existing.thesis ?? {}).map(([key, value]) => [
          key,
          value ?? [],
        ]),
      ),
      beliefs: mergeUnique(existing.thesis?.beliefs, draft.thesis.beliefs),
      enemies: mergeUnique(existing.thesis?.enemies, draft.thesis.enemies),
      proofPoints: mergeUnique(
        existing.thesis?.proofPoints,
        draft.thesis.proofPoints,
      ),
    };
    for (const key of EXPERT_OWNED_THESIS_KEYS) {
      thesis[key] = draft.thesis[key] ?? [];
    }

    return this.update(
      existing.id,
      {
        audience: mergeUnique(existing.audience, draft.audience),
        description: existing.description ?? draft.description,
        guardrails: mergeUnique(existing.guardrails, draft.guardrails),
        isDefault: true,
        label: existing.label || draft.label,
        metadata: { ...existing.metadata, ...draft.metadata },
        platforms: mergeUnique(existing.platforms, draft.platforms),
        thesis,
        voice: {
          ...existing.voice,
          bannedPhrases: mergeUnique(
            existing.voice?.bannedPhrases,
            draft.voice.bannedPhrases,
          ),
          stance: existing.voice?.stance ?? draft.voice.stance,
          style: existing.voice?.style ?? draft.voice.style,
          tone: existing.voice?.tone ?? draft.voice.tone,
          vocabulary: mergeUnique(
            existing.voice?.vocabulary,
            draft.voice.vocabulary,
          ),
        },
      },
      params.organizationId,
      { positioning: draft.positioning },
      expertPathChange(params.userId),
    );
  }

  /**
   * Create or merge a seed payload into the brand's default harness profile.
   * Existing operator examples are preserved; seed examples append when new.
   */
  async upsertSeedForBrand(params: {
    organizationId: string;
    userId: string;
    brandId: string;
    seed: HarnessPackSeed;
  }): Promise<HarnessProfileDocument> {
    const existing = await this.getActiveForBrand(
      params.organizationId,
      params.brandId,
    );
    const { seedRules, ...payload } = packSeedToProfilePayload(
      params.seed,
      params.brandId,
    );
    const examples = mergeSeedIntoExistingExamples(
      existing?.examples,
      params.seed,
    );

    if (!existing) {
      return this.create(
        {
          ...payload,
          examples,
        },
        params.organizationId,
        params.userId,
        { seedRules },
        seedChange(params.userId),
      );
    }

    const previous = existing.seedRules;
    const seededRules = {
      evaluationCriteria: reconcileSeedRules(
        existing.rules?.evaluationCriteria,
        previous?.evaluationCriteria,
        seedRules.evaluationCriteria,
      ),
      styleDirectives: reconcileSeedRules(
        existing.rules?.styleDirectives,
        previous?.styleDirectives,
        seedRules.styleDirectives,
      ),
      systemDirectives: reconcileSeedRules(
        existing.rules?.systemDirectives,
        previous?.systemDirectives,
        seedRules.systemDirectives,
      ),
    } satisfies IHarnessProfileRules;
    // Before the seed kept every directive, it filed the first two style
    // directives as the voice style and tone and the system directives as
    // beliefs. Those exact lines now live in `rules`, so drop the old copies.
    const legacyStyleKeys = new Set(
      (params.seed.styleDirectives ?? []).slice(0, 2).map(seedRuleKey),
    );
    const legacyBeliefKeys = new Set(
      (params.seed.systemDirectives ?? []).map(seedRuleKey),
    );
    const isLegacyStyle = (value: string | undefined): boolean =>
      Boolean(value) && legacyStyleKeys.has(seedRuleKey(value as string));

    return this.update(
      existing.id,
      {
        audience:
          payload.audience.length > 0 ? payload.audience : existing.audience,
        description: existing.description ?? payload.description,
        examples,
        guardrails: reconcileSeedRules(
          existing.guardrails,
          previous?.guardrails,
          seedRules.guardrails,
        ),
        handles: { ...payload.handles, ...existing.handles },
        isDefault: true,
        label: existing.label || payload.label,
        rules: seededRules,
        thesis: {
          ...existing.thesis,
          beliefs: (existing.thesis?.beliefs ?? []).filter(
            (belief) => !legacyBeliefKeys.has(seedRuleKey(belief)),
          ),
          offers:
            payload.thesis.offers.length > 0
              ? payload.thesis.offers
              : (existing.thesis?.offers ?? []),
        },
        voice: {
          ...existing.voice,
          bannedPhrases: reconcileSeedRules(
            existing.voice?.bannedPhrases,
            previous?.bannedPhrases,
            seedRules.bannedPhrases,
          ),
          style: isLegacyStyle(existing.voice?.style)
            ? undefined
            : existing.voice?.style,
          tone: isLegacyStyle(existing.voice?.tone)
            ? undefined
            : existing.voice?.tone,
        },
      },
      params.organizationId,
      { seedRules },
      seedChange(params.userId),
    );
  }

  private async findOneRaw(
    id: string,
    organizationId: string,
  ): Promise<PrismaHarnessProfile> {
    return findOrThrow(
      this.prisma.harnessProfile,
      {
        where: scopedWhere(organizationId, { id }),
      },
      'Harness profile',
    );
  }

  /**
   * Writes a change to the profile row and appends the revision that records
   * it, in one transaction. The version comes from an atomic increment, so
   * concurrent writers each get their own revision number.
   */
  private async applyChange(
    organizationId: string,
    id: string,
    data: Prisma.HarnessProfileUpdateManyMutationInput,
    change: HarnessProfileChange,
    rolledBackToVersion?: number,
  ): Promise<PrismaHarnessProfile> {
    return this.prisma.$transaction(async (tx) => {
      const claimed = await tx.harnessProfile.updateManyAndReturn({
        data: { ...data, currentVersion: { increment: 1 } },
        where: scopedWhere(organizationId, { id }),
      });
      const updated = claimed[0];
      if (!updated) {
        throw new NotFoundException('Harness profile');
      }
      await this.recordRevision(tx, updated, change, rolledBackToVersion);
      return updated;
    });
  }

  private async recordRevision(
    tx: Pick<Prisma.TransactionClient, 'harnessProfileRevision'>,
    profile: PrismaHarnessProfile,
    change: HarnessProfileChange,
    rolledBackToVersion?: number,
  ): Promise<void> {
    await tx.harnessProfileRevision.create({
      data: {
        actorLabel: change.actorLabel,
        actorUserId: change.actorUserId,
        brandId: profile.brandId,
        harnessProfileId: profile.id,
        organizationId: profile.organizationId,
        rolledBackToVersion,
        snapshot: toPrismaJson({
          content: readRecord(profile.content),
          description: profile.description,
          isDefault: profile.isDefault,
          isDeleted: profile.isDeleted,
          label: profile.label,
          scope: profile.scope,
          status: profile.status,
        }),
        source: change.source,
        version: profile.currentVersion,
      },
    });
  }

  private async unsetDefaultForBrand(
    organizationId: string,
    brandId: string,
    excludeId: string | undefined,
    change: HarnessProfileChange,
  ): Promise<void> {
    const profiles = await this.findForBrand(organizationId, brandId);
    const profilesToUpdate = profiles.filter(
      (profile) => profile.id !== excludeId && profile.isDefault,
    );

    for (const profile of profilesToUpdate) {
      await this.applyChange(
        organizationId,
        profile.id,
        { isDefault: false },
        change,
      );
    }
  }

  private normalizeProfile(
    profile: PrismaHarnessProfile,
  ): HarnessProfileDocument {
    const data = readRecord(profile.content);
    const voiceRecord = readRecord(data.voice);

    return {
      ...profile,
      ...data,
      audience: readStringArray(data.audience),
      avoidFeedback: readAvoidFeedback(data.avoidFeedback),
      goodFeedback: readGoodFeedback(data.goodFeedback),
      brandId: profile.brandId,
      createdBy: profile.createdById,
      description: profile.description ?? undefined,
      examples: readStringArrayRecord(data.examples) as IHarnessProfileExamples,
      guardrails: readStringArray(data.guardrails),
      handles: readStringRecord(data.handles),
      isDefault: profile.isDefault,
      label: profile.label,
      metadata: readRecord(data.metadata),
      organization: profile.organizationId,
      platforms: readStringArray(data.platforms),
      positioning: readPositioning(data.positioning),
      profileType: HARNESS_PROFILE_TYPE,
      rules: readStringArrayRecord(data.rules) as IHarnessProfileRules,
      scope: this.readScope(profile.scope),
      seedRules: readStringArrayRecord(
        data.seedRules,
      ) as IHarnessProfileSeedRules,
      status: this.readStatus(profile.status),
      structure: readStringArrayRecord(
        data.structure,
      ) as IHarnessProfileStructure,
      thesis: readStringArrayRecord(data.thesis) as IHarnessProfileThesis,
      voice: {
        ...voiceRecord,
        aggression: readString(voiceRecord.aggression),
        bannedPhrases: readStringArray(voiceRecord.bannedPhrases),
        sarcasm: readString(voiceRecord.sarcasm),
        stance: readString(voiceRecord.stance),
        style: readString(voiceRecord.style),
        tone: readString(voiceRecord.tone),
        vocabulary: readStringArray(voiceRecord.vocabulary),
      } as IHarnessProfileVoice,
    } as HarnessProfileDocument;
  }

  /** Splits the normalized payload into the profile's columns and its `content`. */
  private splitPayload(
    data: ReturnType<HarnessProfilesService['normalizePayload']>,
  ) {
    const content: Record<string, unknown> = { ...data };
    for (const field of COLUMN_FIELDS) {
      delete content[field];
    }
    return {
      columns: {
        description: data.description ?? null,
        isDefault: data.isDefault,
        label: data.label,
        scope: data.scope,
        status: data.status,
      },
      content,
    };
  }

  private normalizePayload(
    dto: Partial<UpsertHarnessProfileDto> & {
      brandId: string;
      label: string;
      scope: HarnessProfileScope;
    },
    isDefault: boolean,
    serverFields: HarnessProfileServerFields = {},
  ) {
    const positioning = readPositioning(serverFields.positioning);
    const seedRules = readStringArrayRecord(serverFields.seedRules);
    return {
      ...(positioning ? { positioning } : {}),
      ...(Object.keys(seedRules).length > 0 ? { seedRules } : {}),
      rules: readStringArrayRecord(dto.rules),
      audience: readStringArray(dto.audience),
      avoidFeedback: readAvoidFeedback(dto.avoidFeedback),
      goodFeedback: readGoodFeedback(dto.goodFeedback),
      brandId: dto.brandId,
      description: readString(dto.description),
      examples: readStringArrayRecord(dto.examples),
      guardrails: readStringArray(dto.guardrails),
      handles: readStringRecord(dto.handles),
      isDefault,
      label: dto.label,
      metadata: readRecord(dto.metadata),
      platforms: readStringArray(dto.platforms),
      profileType: HARNESS_PROFILE_TYPE,
      scope: this.readScope(dto.scope),
      status: this.readStatus(dto.status),
      structure: readStringArrayRecord(dto.structure),
      thesis: readStringArrayRecord(dto.thesis),
      voice: {
        ...readRecord(dto.voice),
        bannedPhrases: readStringArray(readRecord(dto.voice).bannedPhrases),
        vocabulary: readStringArray(readRecord(dto.voice).vocabulary),
      },
    };
  }

  private readScope(value: unknown): HarnessProfileScope {
    return value === 'brand' ||
      value === 'channel' ||
      value === 'company' ||
      value === 'founder'
      ? value
      : 'brand';
  }

  private readStatus(value: unknown): HarnessProfileStatus {
    return value === 'draft' ? 'draft' : 'active';
  }

  private toContribution(
    profile: HarnessProfileDocument,
  ): ContentHarnessContribution {
    const voice = profile.voice ?? {};
    const thesis = profile.thesis ?? {};
    const structure = profile.structure ?? {};
    const examples = profile.examples ?? {};
    const rules = profile.rules ?? {};
    const styleDirectives = [
      `Harness profile: ${profile.label} (${profile.scope}).`,
      profile.audience.length
        ? `Write for: ${profile.audience.join(', ')}.`
        : undefined,
      voice.tone ? `Voice tone: ${voice.tone}.` : undefined,
      voice.style ? `Voice style: ${voice.style}.` : undefined,
      voice.stance ? `Point of view: ${voice.stance}.` : undefined,
      voice.aggression ? `Edge level: ${voice.aggression}.` : undefined,
      voice.sarcasm ? `Sarcasm mode: ${voice.sarcasm}.` : undefined,
      voice.vocabulary?.length
        ? `Use native vocabulary: ${voice.vocabulary.join(', ')}.`
        : undefined,
      structure.lineRules?.length
        ? `Line rules: ${structure.lineRules.join(' | ')}.`
        : undefined,
      structure.transitions?.length
        ? `Transitions: ${structure.transitions.join(' | ')}.`
        : undefined,
      ...(rules.styleDirectives ?? []),
    ].filter((item): item is string => Boolean(item));

    const systemDirectives = [
      thesis.bigDomino?.length
        ? `Big Domino — every piece ladders to this belief: ${thesis.bigDomino.join(' | ')}`
        : undefined,
      thesis.originStory?.length
        ? `Origin story (use as lived experience, never embellish): ${thesis.originStory.join(' | ')}`
        : undefined,
      thesis.newOpportunity?.length
        ? `Frame as a new opportunity, not an improvement: ${thesis.newOpportunity.join(' | ')}`
        : undefined,
      thesis.transformation?.length
        ? `Transformation delivered: ${thesis.transformation.join(' | ')}`
        : undefined,
      thesis.notFor?.length
        ? `Not for: ${thesis.notFor.join(' | ')}`
        : undefined,
      thesis.beliefs?.length
        ? `Core beliefs: ${thesis.beliefs.join(' | ')}.`
        : undefined,
      thesis.enemies?.length
        ? `Oppose: ${thesis.enemies.join(' | ')}.`
        : undefined,
      thesis.offers?.length
        ? `Commercial angle: ${thesis.offers.join(' | ')}.`
        : undefined,
      thesis.proofPoints?.length
        ? `Proof points: ${thesis.proofPoints.join(' | ')}.`
        : undefined,
      ...(rules.systemDirectives ?? []),
    ].filter((item): item is string => Boolean(item));

    const guardrails = [
      ...profile.guardrails,
      ...(voice.bannedPhrases?.map((phrase) => `Avoid phrase: ${phrase}.`) ??
        []),
    ];

    const evaluationCriteria = [
      structure.shortFormSkeleton?.length
        ? `Short-form structure follows: ${structure.shortFormSkeleton.join(' -> ')}.`
        : undefined,
      structure.longFormSkeleton?.length
        ? `Long-form structure follows: ${structure.longFormSkeleton.join(' -> ')}.`
        : undefined,
      structure.endings?.length
        ? `Conclusion style matches: ${structure.endings.join(' | ')}.`
        : undefined,
      ...(rules.evaluationCriteria ?? []),
    ].filter((item): item is string => Boolean(item));

    const goodSources =
      examples.good?.map((content, index) => ({
        content,
        id: `harness-${profile.id}-good-${index}`,
        kind: 'brand_example' as const,
        source: profile.label,
        weight: 0.9,
      })) ?? [];
    const avoidSources =
      examples.avoid?.map((content, index) => ({
        content,
        id: `harness-${profile.id}-avoid-${index}`,
        kind: 'anti_example' as const,
        source: profile.label,
        weight: 0.8,
      })) ?? [];

    return {
      evaluationCriteria,
      guardrails,
      sources: [...goodSources, ...avoidSources],
      styleDirectives,
      systemDirectives,
    };
  }
}
