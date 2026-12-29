import {
  memoryOriginMetadata,
  visibleMemoryWhere,
} from '@api/action-origin/youtube-app-only.memories';
import {
  AGENT_MEMORY_CONTENT_TYPES,
  AGENT_MEMORY_KINDS,
  AGENT_MEMORY_LEGACY_SCOPE_ALIASES,
  AGENT_MEMORY_SCOPES,
  type AgentMemoryContentType,
  type AgentMemoryDocument,
  type AgentMemoryKind,
  type AgentMemoryScope,
} from '@api/collections/agent-memories/schemas/agent-memory.schema';
import {
  getMemoryCreatedAtMs,
  normalizeScore,
  normalizeText,
  scoreFeedbackMemory,
} from '@api/collections/agent-memories/utils/agent-memory-feedback-scoring.util';
import { assertMemoryReferencesOwned } from '@api/collections/agent-memories/utils/assert-memory-references-owned.util';
import { softDeleteContextEntries } from '@api/collections/contexts/utils/knowledge-chunk.util';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import type { PageWindow } from '@api/helpers/dto/pagination-query.dto';
import { buildPaginatedResult } from '@api/helpers/utils/paginated-result/paginated-result.util';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { BaseService } from '@api/shared/services/base/base.service';
import { findOrThrow } from '@api/shared/utils/find-or-throw/find-or-throw.util';
import { scopedWhere } from '@api/tenancy/scoped-where';
import type { AggregatePaginateResult } from '@api/types/aggregate-paginate-result';
import { hasOrganizationBilling } from '@genfeedai/config';
import {
  ContentSkillCategory,
  KnowledgeMemoryScope,
} from '@genfeedai/contracts';
import { Prisma } from '@genfeedai/prisma';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';

const NON_ALPHANUMERIC_RUN_PATTERN = /[^a-z0-9]+/i;

interface CreateAgentMemoryPayload {
  campaignId?: string;
  content: string;
  summary?: string;
  tags?: string[];
  sourceMessageId?: string;
  kind?: AgentMemoryKind;
  scope?: AgentMemoryScope;
  contentType?: AgentMemoryContentType;
  brandId?: string;
  platform?: string;
  sourceType?: string;
  sourceUrl?: string;
  sourceContentId?: string;
  importance?: number;
  confidence?: number;
  performanceSnapshot?: Record<string, unknown>;
}

interface MemoryQueryOptions {
  campaignId?: string;
  query?: string;
  contentType?: string;
  brandId?: string;
  pinnedMemoryIds?: string[];
  platform?: string;
  limit?: number;
}

export interface AgentFeedbackMemoryInfluence {
  matchedPromptTerms: string[];
  reasons: string[];
  rankingFactors: Record<string, number>;
  score: number;
}

export interface AgentFeedbackMemoryDocument extends AgentMemoryDocument {
  generationInfluence: AgentFeedbackMemoryInfluence;
}

@Traced()
@Injectable()
export class AgentMemoriesService extends BaseService<
  AgentMemoryDocument,
  Partial<AgentMemoryDocument>,
  Partial<AgentMemoryDocument>,
  Prisma.AgentMemoryWhereInput
> {
  constructor(
    public readonly prisma: PrismaService,
    public readonly logger: LoggerService,
  ) {
    super(prisma, 'agentMemory', logger);
  }

  async listForUser(
    userId: string,
    organizationId: string,
    options: { limit?: number } = {},
  ): Promise<AgentMemoryDocument[]> {
    const { limit = 100 } = options;
    return this.delegate.findMany({
      where: {
        ...(await visibleMemoryWhere(this.prisma, organizationId)),
        isDeleted: false,
        organizationId,
        userId,
      },
      orderBy: { createdAt: 'desc' },
      take: limit,
    }) as Promise<AgentMemoryDocument[]>;
  }

  /**
   * The requesting user's own PERSONAL memories. These are private to their
   * author, so the filter is always the caller's `userId`.
   */
  async listPersonalForUser(
    userId: string,
    organizationId: string,
    options: { limit?: number } = {},
  ): Promise<AgentMemoryDocument[]> {
    const { limit = 100 } = options;
    return this.delegate.findMany({
      where: {
        ...(await visibleMemoryWhere(this.prisma, organizationId)),
        isDeleted: false,
        organizationId,
        scope: KnowledgeMemoryScope.PERSONAL,
        userId,
      },
      orderBy: { createdAt: 'desc' },
      take: limit,
    }) as Promise<AgentMemoryDocument[]>;
  }

  /**
   * Read-only list of BRAND-scope memories for a brand in the caller's
   * organization. Any member may read them; governance (archive / promote)
   * stays on the owner/admin organization endpoints.
   */
  async listForBrand(
    brandId: string,
    organizationId: string,
    options: { limit?: number } = {},
  ): Promise<AgentMemoryDocument[]> {
    const brand = await this.prisma.brand.findFirst({
      select: { id: true },
      where: { id: brandId, isDeleted: false, organizationId },
    });
    if (!brand) {
      throw new NotFoundException('Brand', brandId);
    }

    const { limit = 100 } = options;
    return this.delegate.findMany({
      where: {
        ...(await visibleMemoryWhere(this.prisma, organizationId)),
        brandId,
        isDeleted: false,
        organizationId,
        scope: KnowledgeMemoryScope.BRAND,
      },
      orderBy: { createdAt: 'desc' },
      take: limit,
    }) as Promise<AgentMemoryDocument[]>;
  }

  /**
   * Archive one of the caller's own PERSONAL memories (soft delete plus the
   * context entries derived from it). Brand and org memories keep their
   * owner/admin archive path.
   */
  async archivePersonalMemory(
    memoryId: string,
    userId: string,
    organizationId: string,
  ): Promise<AgentMemoryDocument> {
    return this.prisma.$transaction(async (tx) => {
      await this.lockMemory(tx, organizationId, memoryId);
      const memory = (await findOrThrow(
        tx.agentMemory,
        {
          where: {
            id: memoryId,
            isDeleted: false,
            organizationId,
            scope: KnowledgeMemoryScope.PERSONAL,
            userId,
          },
        },
        'Memory entry',
        memoryId,
      )) as AgentMemoryDocument;

      await tx.agentMemory.updateMany({
        data: { isDeleted: true },
        where: {
          id: memoryId,
          isDeleted: false,
          organizationId,
          userId,
        },
      });

      await this.archiveDerivedContextEntries(memory, organizationId, tx);
      return {
        ...memory,
        isDeleted: true,
      };
    });
  }

  async listForOrganization(
    organizationId: string,
    window: PageWindow,
    orderBy: Prisma.AgentMemoryOrderByWithRelationInput[] = [
      { createdAt: 'desc' },
      { id: 'desc' },
    ],
  ): Promise<AggregatePaginateResult<AgentMemoryDocument>> {
    if (!hasOrganizationBilling()) {
      throw new ForbiddenException(
        'Organization-wide memory listing requires organization billing.',
      );
    }

    const where = {
      ...(await visibleMemoryWhere(this.prisma, organizationId)),
      isDeleted: false,
      organizationId,
      scope: {
        in: [KnowledgeMemoryScope.BRAND, KnowledgeMemoryScope.ORG],
      },
    };
    const [docs, totalDocs] = await Promise.all([
      this.delegate.findMany({
        include: {
          user: {
            select: {
              email: true,
              handle: true,
              id: true,
              name: true,
            },
          },
        },
        orderBy,
        skip: window.skip,
        take: window.limit,
        where,
      }) as Promise<AgentMemoryDocument[]>,
      this.delegate.count({ where }),
    ]);

    return buildPaginatedResult(docs, totalDocs, window.page, window.limit);
  }

  async createMemory(
    userId: string,
    organizationId: string,
    payload: CreateAgentMemoryPayload,
    options: { verifyProvenance?: boolean } = {},
  ): Promise<AgentMemoryDocument> {
    const scope = this.normalizeScope(payload.scope);
    this.assertWritableScope(scope, payload.brandId);
    const campaignId = payload.campaignId
      ? this.requireCampaignId(payload.campaignId)
      : undefined;
    // The brand and the campaign are foreign keys, so they are always checked.
    // The two source ids are labels; only a caller that names them (a member or
    // the agent acting for one) is asked to prove they are in the organization.
    await assertMemoryReferencesOwned(this.prisma, organizationId, {
      brandId: payload.brandId,
      campaignId,
      ...(options.verifyProvenance
        ? {
            sourceContentId: payload.sourceContentId,
            sourceMessageId: payload.sourceMessageId,
          }
        : {}),
    });

    return this.prisma.$transaction(async (tx) => {
      const memory = await tx.agentMemory.create({
        data: {
          brandId: payload.brandId,
          campaignId,
          confidence: normalizeScore(payload.confidence, 0.5),
          content: payload.content,
          contentType: this.normalizeContentType(payload.contentType),
          importance: normalizeScore(payload.importance, 0.5),
          isDeleted: false,
          kind: this.normalizeKind(payload.kind),
          ...memoryOriginMetadata(),
          organizationId,
          performanceSnapshot: payload.performanceSnapshot as
            | Prisma.InputJsonValue
            | undefined,
          platform: payload.platform,
          scope,
          sourceContentId: payload.sourceContentId,
          sourceMessageId: payload.sourceMessageId,
          sourceType: payload.sourceType,
          sourceUrl: payload.sourceUrl,
          summary: payload.summary,
          tags: payload.tags ?? [],
          userId,
        },
      });
      const revision = await tx.agentMemoryRevision.create({
        data: {
          confidence: memory.confidence,
          content: memory.content ?? '',
          importance: memory.importance,
          kind: 'original',
          memoryId: memory.id,
          organizationId,
          originalCreatedAt: memory.createdAt,
          originalOwnerUserId: userId,
          provenance: this.provenanceOf(memory),
          revision: 1,
          summary: memory.summary,
          tags: memory.tags,
        },
      });
      return (await tx.agentMemory.update({
        data: { currentRevisionId: revision.id },
        where: scopedWhere(organizationId, { id: memory.id }),
      })) as AgentMemoryDocument;
    });
  }

  async getCampaignMemories(
    campaignId: string,
    organizationId: string,
    contentType?: AgentMemoryContentType,
  ): Promise<AgentMemoryDocument[]> {
    const validatedCampaignId = this.requireCampaignId(campaignId);

    const filter: Prisma.AgentMemoryWhereInput = {
      ...(await visibleMemoryWhere(this.prisma, organizationId)),
      campaignId: validatedCampaignId,
      isDeleted: false,
      organizationId,
    };

    const normalizedContentType =
      this.normalizeOptionalContentType(contentType);
    if (normalizedContentType) {
      filter.contentType = normalizedContentType;
    }

    return this.delegate.findMany({
      where: filter,
      orderBy: { createdAt: 'desc' },
      take: 100,
    }) as Promise<AgentMemoryDocument[]>;
  }

  async saveCampaignMemory(
    userId: string,
    organizationId: string,
    campaignId: string,
    payload: Omit<CreateAgentMemoryPayload, 'campaignId' | 'scope'>,
  ): Promise<AgentMemoryDocument> {
    return await this.createMemory(userId, organizationId, {
      ...payload,
      campaignId,
      scope: KnowledgeMemoryScope.BRAND,
    });
  }

  async getMemoriesForPrompt(
    userId: string,
    organizationId: string,
    options: MemoryQueryOptions = {},
  ): Promise<AgentMemoryDocument[]> {
    return await this.getFeedbackMemoriesForGeneration(
      userId,
      organizationId,
      options,
    );
  }

  async getFeedbackMemoriesForGeneration(
    userId: string,
    organizationId: string,
    options: MemoryQueryOptions = {},
  ): Promise<AgentFeedbackMemoryDocument[]> {
    const allMemories = await this.listVisibleForGeneration(
      userId,
      organizationId,
      options,
    );
    const pinnedMemoryIds = new Set(options.pinnedMemoryIds ?? []);
    const normalizedQuery = options.query?.toLowerCase() ?? '';
    const queryTerms = new Set(
      normalizedQuery
        .split(NON_ALPHANUMERIC_RUN_PATTERN)
        .map((term) => term.trim())
        .filter((term) => term.length >= 3),
    );
    const requestedType = this.normalizeContentType(options.contentType);
    const requestedBrandId = options.brandId;
    const requestedPlatform = normalizeText(options.platform);
    const scored = allMemories
      .map((memory) => {
        const influence = scoreFeedbackMemory(memory, {
          pinnedMemoryIds,
          queryTerms,
          requestedBrandId,
          requestedPlatform,
          requestedType,
        });

        return {
          influence,
          memory,
        };
      })
      .filter((entry) => entry.influence.score > 0)
      .sort((left, right) => {
        if (right.influence.score !== left.influence.score) {
          return right.influence.score - left.influence.score;
        }

        const leftTime = getMemoryCreatedAtMs(left.memory);
        const rightTime = getMemoryCreatedAtMs(right.memory);
        return rightTime - leftTime;
      })
      .slice(0, options.limit ?? 8)
      .map(
        (entry) =>
          ({
            ...entry.memory,
            generationInfluence: entry.influence,
          }) as AgentFeedbackMemoryDocument,
      );

    return scored;
  }

  async removeMemory(
    memoryId: string,
    userId: string,
    organizationId: string,
  ): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      await this.lockMemory(tx, organizationId, memoryId);
      const memory = (await findOrThrow(
        tx.agentMemory,
        {
          where: {
            id: memoryId,
            isDeleted: false,
            organizationId,
            userId,
          },
        },
        'Memory entry',
        memoryId,
      )) as AgentMemoryDocument;

      await tx.agentMemory.update({
        data: { isDeleted: true },
        where: scopedWhere(organizationId, { id: memoryId, userId }),
      });
      await this.archiveDerivedContextEntries(memory, organizationId, tx);
    });
  }

  async archiveMemory(
    memoryId: string,
    organizationId: string,
  ): Promise<AgentMemoryDocument> {
    if (!hasOrganizationBilling()) {
      throw new ForbiddenException(
        'Organization-wide memory archive requires organization billing.',
      );
    }

    return this.prisma.$transaction(async (tx) => {
      await this.lockMemory(tx, organizationId, memoryId);
      const memory = (await findOrThrow(
        tx.agentMemory,
        {
          where: {
            id: memoryId,
            isDeleted: false,
            organizationId,
            scope: {
              in: [KnowledgeMemoryScope.BRAND, KnowledgeMemoryScope.ORG],
            },
          },
        },
        'Memory entry',
        memoryId,
      )) as AgentMemoryDocument;

      await tx.agentMemory.updateMany({
        data: { isDeleted: true },
        where: {
          id: memoryId,
          isDeleted: false,
          organizationId,
        },
      });

      await this.archiveDerivedContextEntries(memory, organizationId, tx);
      return {
        ...memory,
        isDeleted: true,
      };
    });
  }

  async promoteMemory(
    memoryId: string,
    organizationId: string,
    actorUserId: string,
  ): Promise<AgentMemoryDocument> {
    if (!hasOrganizationBilling()) {
      throw new ForbiddenException(
        'Organization-wide memory promotion requires organization billing.',
      );
    }

    return this.prisma.$transaction(async (tx) => {
      await this.lockMemory(tx, organizationId, memoryId);
      const memory = (await findOrThrow(
        tx.agentMemory,
        {
          where: {
            id: memoryId,
            isDeleted: false,
            organizationId,
            scope: {
              in: [KnowledgeMemoryScope.BRAND, KnowledgeMemoryScope.ORG],
            },
          },
        },
        'Memory entry',
        memoryId,
      )) as AgentMemoryDocument;

      if (memory.promotedSkillId) {
        throw new ConflictException(
          'This memory has already been promoted into a skill.',
        );
      }

      const label = this.skillLabelFor(memory);
      const promotedAt = new Date();
      const skill = await tx.skill.create({
        data: {
          config: {
            category: ContentSkillCategory.WRITING,
            channels: [],
            defaultInstructions: memory.content ?? label,
            description: memory.summary || label,
            isBuiltIn: false,
            isEnabled: true,
            modalities: ['text'],
            name: label,
            promotedAt: promotedAt.toISOString(),
            promotedByUserId: actorUserId,
            slug: `memory-${memoryId}`,
            source: 'custom',
            sourceMemoryId: memoryId,
            status: 'published',
            workflowStage: 'creation',
          } as Prisma.InputJsonValue,
          isDeleted: false,
          label,
          organizationId,
        },
      });

      const claimed = await tx.agentMemory.updateMany({
        data: {
          promotedAt,
          promotedByUserId: actorUserId,
          // The skill was written from the content of this revision; a later
          // correction does not rewrite the skill.
          promotedRevisionId: memory.currentRevisionId,
          promotedSkillId: skill.id,
        },
        where: {
          id: memoryId,
          isDeleted: false,
          organizationId,
          promotedSkillId: null,
        },
      });
      if (claimed.count !== 1) {
        throw new ConflictException(
          'This memory has already been promoted into a skill.',
        );
      }

      return (await tx.agentMemory.findFirst({
        where: { id: memoryId, isDeleted: false, organizationId },
      })) as AgentMemoryDocument;
    });
  }

  async rejectMemoryPromotion(
    memoryId: string,
    organizationId: string,
  ): Promise<AgentMemoryDocument> {
    if (!hasOrganizationBilling()) {
      throw new ForbiddenException(
        'Organization-wide memory promotion requires organization billing.',
      );
    }

    return findOrThrow(
      this.delegate,
      {
        where: {
          id: memoryId,
          isDeleted: false,
          organizationId,
          scope: {
            in: [KnowledgeMemoryScope.BRAND, KnowledgeMemoryScope.ORG],
          },
        },
      },
      'Memory entry',
      memoryId,
    ) as Promise<AgentMemoryDocument>;
  }

  /**
   * Several memories can come from one post or campaign, so sharing that source
   * is not enough to retire an entry. Entries from before the link to the
   * memory existed are recognised by its id, or by its source and content.
   */
  private async archiveDerivedContextEntries(
    memory: AgentMemoryDocument,
    organizationId: string,
    tx: Prisma.TransactionClient,
  ): Promise<void> {
    const cameFrom = (sourceId: string): Prisma.ContextEntryWhereInput => ({
      data: { equals: sourceId, path: ['metadata', 'sourceId'] },
    });
    const derived: Prisma.ContextEntryWhereInput[] = [
      { sourceAgentMemoryId: memory.id },
      cameFrom(memory.id),
    ];
    if (memory.sourceContentId && memory.content) {
      derived.push({
        AND: [
          { sourceAgentMemoryId: null },
          cameFrom(memory.sourceContentId),
          { data: { equals: memory.content, path: ['content'] } },
        ],
      });
    }
    await softDeleteContextEntries(tx, organizationId, { OR: derived });
  }

  private skillLabelFor(memory: AgentMemoryDocument): string {
    const summary =
      typeof memory.summary === 'string' ? memory.summary.trim() : '';
    if (summary) {
      return summary.slice(0, 140);
    }
    const content =
      typeof memory.content === 'string' ? memory.content.trim() : '';
    if (content) {
      return content.slice(0, 140);
    }
    return `Promoted memory ${memory.id}`;
  }

  /**
   * Serialises every change to one memory (correction, archive, promotion), so
   * none of them works from content another has just replaced.
   */
  private async lockMemory(
    tx: Prisma.TransactionClient,
    organizationId: string,
    memoryId: string,
  ): Promise<void> {
    await tx.$queryRaw(
      Prisma.sql`SELECT "id" FROM "agent_memories" WHERE "id" = ${memoryId} AND "organizationId" = ${organizationId} AND "isDeleted" = false FOR UPDATE`,
    );
  }

  /** The source fields a revision keeps so the memory's origin stays explainable. */
  private provenanceOf(memory: {
    sourceContentId?: string | null;
    sourceMessageId?: string | null;
    sourceType?: string | null;
    sourceUrl?: string | null;
  }): Prisma.InputJsonObject {
    return {
      ...(memory.sourceContentId
        ? { sourceContentId: memory.sourceContentId }
        : {}),
      ...(memory.sourceMessageId
        ? { sourceMessageId: memory.sourceMessageId }
        : {}),
      ...(memory.sourceType ? { sourceType: memory.sourceType } : {}),
      ...(memory.sourceUrl ? { sourceUrl: memory.sourceUrl } : {}),
    };
  }

  private normalizeKind(value?: string): AgentMemoryKind {
    if (value && AGENT_MEMORY_KINDS.includes(value as AgentMemoryKind)) {
      return value as AgentMemoryKind;
    }

    return 'instruction';
  }

  private async listVisibleForGeneration(
    userId: string,
    organizationId: string,
    options: MemoryQueryOptions,
  ): Promise<AgentMemoryDocument[]> {
    const scopeFilters: Prisma.AgentMemoryWhereInput[] = [
      {
        scope: KnowledgeMemoryScope.PERSONAL,
        userId,
      },
    ];

    if (options.brandId) {
      scopeFilters.push({
        brandId: options.brandId,
        scope: KnowledgeMemoryScope.BRAND,
      });
    }

    if (hasOrganizationBilling()) {
      scopeFilters.push({
        scope: KnowledgeMemoryScope.ORG,
      });
    }

    if (options.campaignId) {
      scopeFilters.push({
        campaignId: this.requireCampaignId(options.campaignId),
      });
    }

    return this.delegate.findMany({
      where: {
        ...(await visibleMemoryWhere(this.prisma, organizationId)),
        isDeleted: false,
        organizationId,
        OR: scopeFilters,
      },
      orderBy: { createdAt: 'desc' },
      take: 200,
    }) as Promise<AgentMemoryDocument[]>;
  }

  private assertWritableScope(scope: AgentMemoryScope, brandId?: string): void {
    if (scope === KnowledgeMemoryScope.ORG && !hasOrganizationBilling()) {
      throw new ForbiddenException(
        'Organization-wide memory requires organization billing.',
      );
    }

    if (scope === KnowledgeMemoryScope.BRAND && !brandId) {
      throw new BadRequestException(
        'Brand-scoped memory requires a valid brandId.',
      );
    }
  }

  private normalizeScope(value?: string): AgentMemoryScope {
    if (!value) {
      return KnowledgeMemoryScope.PERSONAL;
    }

    if (AGENT_MEMORY_SCOPES.includes(value as AgentMemoryScope)) {
      return value as AgentMemoryScope;
    }

    const mapped =
      AGENT_MEMORY_LEGACY_SCOPE_ALIASES[
        value as keyof typeof AGENT_MEMORY_LEGACY_SCOPE_ALIASES
      ];
    if (mapped) {
      return mapped;
    }

    throw new BadRequestException(
      `Memory scope must be one of: ${AGENT_MEMORY_SCOPES.join(', ')}.`,
    );
  }

  private normalizeContentType(value?: string): AgentMemoryContentType {
    if (
      value &&
      AGENT_MEMORY_CONTENT_TYPES.includes(value as AgentMemoryContentType)
    ) {
      return value as AgentMemoryContentType;
    }

    return 'generic';
  }

  private normalizeOptionalContentType(
    value?: string,
  ): AgentMemoryContentType | undefined {
    if (
      value &&
      AGENT_MEMORY_CONTENT_TYPES.includes(value as AgentMemoryContentType)
    ) {
      return value as AgentMemoryContentType;
    }

    return undefined;
  }

  private requireCampaignId(campaignId?: string): string {
    if (!campaignId || campaignId.trim() === '') {
      throw new BadRequestException(
        'Campaign-scoped memory requires a valid campaignId.',
      );
    }

    return campaignId;
  }
}
