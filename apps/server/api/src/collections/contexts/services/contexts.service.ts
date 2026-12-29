import { visibleMemoryEntrySql } from '@api/action-origin/youtube-app-only.memories';
import { assertPlatformAvailable } from '@api/action-origin/youtube-app-only.policy';
import type { WorkflowInitiatingActor } from '@api/authorization/brand-access/workflow-actor.util';
import { AddEntryDto } from '@api/collections/contexts/dto/add-entry.dto';
import { AutoCreateContextDto } from '@api/collections/contexts/dto/autocreate.dto';
import { CreateContextDto } from '@api/collections/contexts/dto/create-context.dto';
import { EnhancePromptDto } from '@api/collections/contexts/dto/enhance-prompt.dto';
import { QueryContextDto } from '@api/collections/contexts/dto/query.dto';
import { UpdateContextDto } from '@api/collections/contexts/dto/update-context.dto';
import type { ContextEmbeddingAdmissionPrincipal } from '@api/collections/contexts/interfaces/context-embedding-write.interface';
import type { ContextBase } from '@api/collections/contexts/schemas/context-base.schema';
import type {
  ContextEntry,
  ContextEntryKnowledgeLink,
  ContextEntrySimilarityResult,
  ContextEntrySimilarityRow,
  ContextPromptEnhancement,
  ContextPromptEntry,
} from '@api/collections/contexts/schemas/context-entry.schema';
import { ContextEmbeddingProviderService } from '@api/collections/contexts/services/context-embedding-provider.service';
import { ContextEmbeddingWriteService } from '@api/collections/contexts/services/context-embedding-write.service';
import {
  buildPromptContextBaseWhere,
  isContextBaseInBrandScope,
} from '@api/collections/contexts/utils/context-brand-scope.util';
import {
  type ContextRetrievalStage,
  measureContextRetrievalStage,
} from '@api/collections/contexts/utils/context-retrieval-metrics.util';
import {
  buildContextSimilarityQuery,
  type ContextSimilarityQueryOptions,
} from '@api/collections/contexts/utils/context-similarity-query.util';
import {
  isKnowledgeSourceKind,
  isKnowledgeSourcePurpose,
} from '@api/collections/contexts/utils/knowledge-source.util';
import { chunkText } from '@api/collections/contexts/utils/text-chunker.util';
import { PUBLISHED_AND_LIVE_WHERE } from '@api/collections/posts/services/post-provider-draft.filter';
import { HandleErrors } from '@api/helpers/decorators/error-handler.decorator';
import { buildPaginatedResult } from '@api/helpers/utils/paginated-result/paginated-result.util';
import { scopedWhere } from '@api/index';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { findOrThrow } from '@api/shared/utils/find-or-throw/find-or-throw.util';
import type { AggregatePaginateResult } from '@api/types/aggregate-paginate-result';
import { PostVisibility, parsePlatform } from '@genfeedai/contracts';
import { postVisibilityReadFilter } from '@genfeedai/contracts/api-types/contracts/scheduler.contract';
import type { KnowledgeRetrievalCitation } from '@genfeedai/contracts/interfaces';
import type { ContextEmbeddingBackfillInput } from '@genfeedai/contracts/interfaces/knowledge-base/context-embedding.interface';
import { Prisma } from '@genfeedai/prisma';
import { LoggerService } from '@libs/logger/logger.service';
import { runHandledRawSql } from '@libs/prisma/brand-limit.context';
import { Traced } from '@libs/tracing/traced';
import { BadRequestException, Injectable } from '@nestjs/common';

@Traced()
@Injectable()
export class ContextsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly logger: LoggerService,
    private readonly embeddingProvider: ContextEmbeddingProviderService,
    private readonly embeddingWriter: ContextEmbeddingWriteService,
  ) {}

  measureRetrievalStage<T>(
    stage: ContextRetrievalStage,
    work: () => Promise<T> | T,
    count?: (result: T) => number,
  ): Promise<T> {
    return measureContextRetrievalStage(this.logger, stage, work, count);
  }

  private isPlainObject(value: unknown): value is Record<string, unknown> {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
  }

  /**
   * Throws BadRequestException when the supplied brandId does not belong to
   * the given organizationId. Used to prevent cross-tenant brand linking.
   */
  private async assertBrandOwnership(
    brandId: string,
    organizationId: string,
  ): Promise<void> {
    const brand = await this.prisma.brand.findFirst({
      select: { id: true },
      where: scopedWhere(organizationId, { id: brandId }),
    });

    if (!brand) {
      throw new BadRequestException(
        `Brand ${brandId} does not belong to this organization`,
      );
    }
  }

  private getDataRecord(value: unknown): Record<string, unknown> {
    return this.isPlainObject(value) ? { ...value } : {};
  }

  private normalizeContextBase(contextBase: ContextBase): ContextBase {
    return {
      ...contextBase,
      ...this.getDataRecord(contextBase.data),
    };
  }

  private normalizeContextBases(contextBases: ContextBase[]): ContextBase[] {
    return contextBases.map((contextBase) =>
      this.normalizeContextBase(contextBase),
    );
  }

  private normalizeContextEntry(entry: ContextEntry): ContextEntry {
    return {
      ...entry,
      ...this.getDataRecord(entry.data),
    };
  }

  private normalizeContextEntries(entries: ContextEntry[]): ContextEntry[] {
    return entries.map((entry) => this.normalizeContextEntry(entry));
  }

  /**
   * Atomically adjust a JSONB usage metric on every listed context base in one
   * statement. The previous read-modify-write of the whole `data` blob lost
   * updates under concurrency; `jsonb_set` moves the increment into Postgres
   * so parallel requests serialize on the row instead of overwriting each
   * other. The metric name is a compile-time union but still bound as a
   * parameter (ARRAY[$n] path / ->> $n) — nothing is interpolated.
   */
  private async adjustContextBaseMetrics(
    contextBaseIds: string[],
    organizationId: string,
    metric: 'entryCount' | 'usageCount',
    delta: number,
  ): Promise<void> {
    if (contextBaseIds.length === 0) {
      return;
    }

    await runHandledRawSql('checked-records', () =>
      this.prisma.$executeRaw(Prisma.sql`
      UPDATE "context_bases"
      SET "data" = jsonb_set(
        COALESCE("data", '{}'::jsonb),
        ARRAY[${metric}],
        to_jsonb(GREATEST(0, COALESCE("data"->>${metric}, '0')::int + ${delta}))
      )
      WHERE "organizationId" = ${organizationId}
        AND "isDeleted" = false
        AND "id" IN (${Prisma.join(contextBaseIds)})
    `),
    );
  }

  @HandleErrors('create context base', 'contexts')
  async create(
    dto: CreateContextDto,
    organizationId: string,
    userId?: string,
  ): Promise<ContextBase> {
    this.logger.debug('Creating context base', {
      label: dto.label,
      organizationId,
      type: dto.type,
    });

    // Validate that the supplied sourceBrand belongs to the caller's org to
    // prevent cross-tenant brand linking.
    if (dto.sourceBrand) {
      await this.assertBrandOwnership(dto.sourceBrand, organizationId);
    }

    const contextBase = await this.prisma.contextBase.create({
      data: {
        ...(userId ? { createdById: userId } : {}),
        ...(dto.sourceBrand ? { sourceBrandId: dto.sourceBrand } : {}),
        data: {
          ...dto,
          category: dto.type,
          entryCount: 0,
          isActive: true,
          type: dto.type,
          usageCount: 0,
        },
        organizationId,
      },
    });

    this.logger.debug('Context base created', {
      contextBaseId: contextBase.id,
    });

    return this.normalizeContextBase(contextBase);
  }

  async findAll(
    organizationId: string,
    filters: {
      category?: string;
      isActive?: boolean;
      search?: string;
      sourceBrandId?: string;
    },
    { limit, page }: { limit: number; page: number },
  ): Promise<AggregatePaginateResult<ContextBase>> {
    const jsonFilters: Prisma.ContextBaseWhereInput[] = [];
    if (filters.category) {
      jsonFilters.push({
        data: { equals: filters.category, path: ['category'] },
      });
    }
    if (filters.isActive !== undefined) {
      jsonFilters.push({
        data: { equals: filters.isActive, path: ['isActive'] },
      });
    }
    if (filters.search) {
      jsonFilters.push({
        data: {
          mode: 'insensitive',
          path: ['label'],
          string_contains: filters.search,
        },
      });
    }

    const where = scopedWhere(organizationId, {
      ...(filters.sourceBrandId
        ? { sourceBrandId: filters.sourceBrandId }
        : {}),
      ...(jsonFilters.length > 0 ? { AND: jsonFilters } : {}),
    });
    const [rows, totalDocs] = await Promise.all([
      this.prisma.contextBase.findMany({
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * limit,
        take: limit,
        where,
      }),
      this.prisma.contextBase.count({ where }),
    ]);

    return buildPaginatedResult(
      this.normalizeContextBases(rows),
      totalDocs,
      page,
      limit,
    );
  }

  async findOne(id: string, organizationId: string): Promise<ContextBase> {
    const contextBase = await findOrThrow(
      this.prisma.contextBase,
      {
        where: scopedWhere(organizationId, { id }),
      },
      'Context base',
    );

    return this.normalizeContextBase(contextBase);
  }

  async update(
    id: string,
    dto: UpdateContextDto,
    organizationId: string,
  ): Promise<ContextBase> {
    const existing = await findOrThrow(
      this.prisma.contextBase,
      { where: scopedWhere(organizationId, { id }) },
      'Context base',
    );

    // Validate that the supplied sourceBrand belongs to the caller's org to
    // prevent cross-tenant brand linking on update.
    if (dto.sourceBrand) {
      await this.assertBrandOwnership(dto.sourceBrand, organizationId);
    }

    const contextBase = await this.prisma.contextBase.update({
      data: {
        ...(dto.sourceBrand !== undefined
          ? { sourceBrandId: dto.sourceBrand }
          : {}),
        data: {
          ...this.getDataRecord(existing.data),
          ...dto,
          ...(dto.type ? { category: dto.type } : {}),
        },
      },
      where: scopedWhere(organizationId, { id }),
    });

    return this.normalizeContextBase(contextBase);
  }

  async remove(id: string, organizationId: string): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      await this.lockRetirementSources(tx, organizationId, id);
      await findOrThrow(
        tx.contextBase,
        { where: scopedWhere(organizationId, { id }) },
        'Context base',
      );
      const where = { contextBaseId: id, organizationId, isDeleted: false };
      await tx.contextEmbeddingJob.updateMany({
        where: {
          organizationId,
          isDeleted: false,
          status: { in: ['PENDING', 'RETRYABLE', 'PROCESSING'] },
          contextEntry: { is: where },
        },
        data: {
          status: 'CANCELLED',
          leaseToken: null,
          leaseExpiresAt: null,
          safeFailureCode: 'SOURCE_RETIRED',
        },
      });
      await tx.contextEntry.updateMany({
        where: scopedWhere(organizationId, where),
        data: { isDeleted: true, embeddingGeneration: { increment: 1 } },
      });
      await tx.contextBase.update({
        where: scopedWhere(organizationId, { id }),
        data: { isDeleted: true },
      });
    });
  }

  private async lockRetirementSources(
    tx: Prisma.TransactionClient,
    organizationId: string,
    contextBaseId: string,
    entryId?: string,
  ): Promise<void> {
    const entryFilter = entryId
      ? Prisma.sql`AND e."id" = ${entryId}`
      : Prisma.empty;
    await tx.$queryRaw(Prisma.sql`SELECT s."id" FROM "knowledge_sources" s
      JOIN "context_entries" e ON e."knowledgeSourceId" = s."id" AND e."organizationId" = s."organizationId"
      WHERE e."organizationId" = ${organizationId} AND e."contextBaseId" = ${contextBaseId} AND e."isDeleted" = false AND s."isDeleted" = false ${entryFilter}
      ORDER BY s."id" FOR UPDATE OF s`);
    await tx.$queryRaw(Prisma.sql`SELECT m."id" FROM "agent_memories" m
      JOIN "context_entries" e ON e."sourceAgentMemoryId" = m."id" AND e."organizationId" = m."organizationId"
      WHERE e."organizationId" = ${organizationId} AND e."contextBaseId" = ${contextBaseId} AND e."isDeleted" = false AND m."isDeleted" = false ${entryFilter}
      ORDER BY m."id" FOR UPDATE OF m`);
    await tx.$queryRaw(Prisma.sql`SELECT "id" FROM "context_bases" WHERE "id" = ${contextBaseId}
      AND "organizationId" = ${organizationId} AND "isDeleted" = false FOR UPDATE`);
  }

  async backfillEmbeddings(
    contextBaseId: string,
    organizationId: string,
    actor: WorkflowInitiatingActor,
    input: ContextEmbeddingBackfillInput,
  ) {
    const result = await this.embeddingWriter.backfill(
      contextBaseId,
      organizationId,
      actor,
      input,
    );
    return {
      ...result,
      contextBase: this.normalizeContextBase(result.contextBase),
    };
  }

  async addEntry(
    contextBaseId: string,
    dto: AddEntryDto,
    organizationId: string,
    knowledgeLink?: ContextEntryKnowledgeLink,
    admissionPrincipal?: ContextEmbeddingAdmissionPrincipal,
  ): Promise<ContextEntry> {
    if (!admissionPrincipal)
      throw new BadRequestException('Context admission requires provenance');
    const entry = await this.embeddingWriter.write({
      contextBaseId,
      dto,
      organizationId,
      knowledgeLink,
      principal: admissionPrincipal,
    });
    return this.normalizeContextEntry(entry);
  }

  async removeEntry(
    contextBaseId: string,
    entryId: string,
    organizationId: string,
  ): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      await this.lockRetirementSources(
        tx,
        organizationId,
        contextBaseId,
        entryId,
      );
      await findOrThrow(
        tx.contextEntry,
        { where: scopedWhere(organizationId, { contextBaseId, id: entryId }) },
        'Entry',
      );
      await tx.contextEmbeddingJob.updateMany({
        where: {
          organizationId,
          contextEntryId: entryId,
          isDeleted: false,
          status: { in: ['PENDING', 'RETRYABLE', 'PROCESSING'] },
        },
        data: {
          status: 'CANCELLED',
          leaseToken: null,
          leaseExpiresAt: null,
          safeFailureCode: 'SOURCE_RETIRED',
        },
      });
      await tx.contextEntry.update({
        where: scopedWhere(organizationId, { id: entryId }),
        data: { isDeleted: true, embeddingGeneration: { increment: 1 } },
      });
      await runHandledRawSql('checked-records', () =>
        tx.$executeRaw(Prisma.sql`UPDATE "context_bases"
        SET "data" = jsonb_set(COALESCE("data", '{}'::jsonb), ARRAY['entryCount'],
          to_jsonb(GREATEST(0, COALESCE("data"->>'entryCount', '0')::int - 1)))
        WHERE "id" = ${contextBaseId} AND "organizationId" = ${organizationId} AND "isDeleted" = false`),
      );
    });
  }

  async enhancePrompt(
    dto: EnhancePromptDto,
    organizationId: string,
    viewerUserId?: string,
  ): Promise<ContextPromptEnhancement> {
    try {
      this.logger.debug('Retrieving prompt context', {
        brandId: dto.brandId,
        contentType: dto.contentType,
        organizationId,
      });

      const contextBases = await this.getRelevantContextBases(
        organizationId,
        dto,
      );

      if (contextBases.length === 0) {
        return {
          context: [],
          enhancedPrompt: dto.prompt,
          estimatedQualityBoost: 0,
          originalPrompt: dto.prompt,
        };
      }

      const relevantEntries = await this.retrieveRelevantEntries(
        contextBases,
        dto.prompt,
        dto.maxResults || 5,
        organizationId,
        viewerUserId,
      );

      if (relevantEntries.length === 0) {
        return {
          context: [],
          enhancedPrompt: dto.prompt,
          estimatedQualityBoost: 0,
          originalPrompt: dto.prompt,
        };
      }

      await this.adjustContextBaseMetrics(
        contextBases.map((base) => String(base.id)),
        organizationId,
        'usageCount',
        1,
      );

      const avgRelevance =
        relevantEntries.reduce((sum, e) => sum + e.relevance, 0) /
        relevantEntries.length;

      return {
        context: relevantEntries,
        enhancedPrompt: dto.prompt,
        estimatedQualityBoost: Math.round(avgRelevance * 50),
        originalPrompt: dto.prompt,
      };
    } catch (error: unknown) {
      this.logger.error('Failed to enhance prompt');
      throw error;
    }
  }

  async queryContext(
    dto: QueryContextDto,
    organizationId: string,
    viewerUserId?: string,
  ): Promise<
    Array<{
      content: string;
      relevance: number;
      metadata?: Record<string, unknown>;
    }>
  > {
    try {
      await this.measureRetrievalStage(
        'scope_validation',
        () => this.findOne(dto.contextBaseId, organizationId),
        () => 1,
      );
      const queryEmbedding = await this.generateEmbedding(dto.query);
      const entries = await this.findSimilarEntries(
        organizationId,
        [dto.contextBaseId],
        queryEmbedding,
        dto.limit || 10,
        dto.minRelevance || 0.7,
        { viewerUserId },
      );

      return entries.map((e) => ({
        content: e.content,
        metadata: e.metadata,
        relevance: e.similarity,
      }));
    } catch (error: unknown) {
      this.logger.error('Failed to query context');
      throw error;
    }
  }

  async autoCreateFromAccount(
    dto: AutoCreateContextDto,
    organizationId: string,
    userId?: string,
    admissionPrincipal?: ContextEmbeddingAdmissionPrincipal,
  ): Promise<ContextBase> {
    assertPlatformAvailable(dto.platform);
    try {
      const contextBase = await this.create(
        {
          description: dto.description,
          label: dto.label,
          source: 'auto-generated',
          sourceBrand: dto.brandId?.toString(),
          sourceUrl: undefined,
          type: 'content_library',
        },
        organizationId,
        userId,
      );

      // posts.platform is product lowercase (String), not Prisma CredentialPlatform.
      const platform = parsePlatform(dto.platform);
      if (!platform) {
        return contextBase;
      }

      const posts = await this.prisma.post.findMany({
        orderBy: { publicationDate: 'desc' },
        take: 100,
        where: scopedWhere(organizationId, {
          brandId: dto.brandId.toString(),
          platform,
          AND: [
            PUBLISHED_AND_LIVE_WHERE,
            postVisibilityReadFilter(PostVisibility.PUBLIC),
          ],
          ...(dto.dateRange
            ? {
                publicationDate: {
                  gte: new Date(dto.dateRange.start),
                  lte: new Date(dto.dateRange.end),
                },
              }
            : {}),
        }),
        select: {
          description: true,
          id: true,
          label: true,
          publicationDate: true,
          scheduledDate: true,
        },
      });

      const contextBaseId = String(contextBase.id);

      for (const post of posts) {
        const content = [post.label, post.description]
          .filter(Boolean)
          .join('\n\n');
        if (!content.trim()) continue;

        const chunks = chunkText(content);
        for (const [chunkIndex, chunk] of chunks.entries()) {
          await this.addEntry(
            contextBaseId,
            {
              content: chunk,
              metadata: {
                chunkIndex,
                platform: dto.platform,
                postId: post.id,
                publishedAt: post.publicationDate || post.scheduledDate,
                source: 'social-post',
                sourceId: post.id,
              },
            },
            organizationId,
            undefined,
            admissionPrincipal,
          );
        }
      }

      return contextBase;
    } catch (error: unknown) {
      this.logger.error('Failed to auto-create context', { error });
      throw error;
    }
  }

  async getStats(
    id: string,
    organizationId: string,
  ): Promise<{
    contextBase: ContextBase;
    totalEntries: number;
    avgRelevanceWeight: number;
    mostRecentEntry?: Date;
    sources: Record<string, number>;
  }> {
    const contextBase = await this.findOne(id, organizationId);

    const entries = this.normalizeContextEntries(
      await this.prisma.contextEntry.findMany({
        where: { contextBaseId: id, isDeleted: false, organizationId },
      }),
    );

    const avgRelevanceWeight =
      entries.length > 0
        ? entries.reduce((sum, e) => sum + (e.relevanceWeight ?? 1), 0) /
          entries.length
        : 0;

    const sources: Record<string, number> = {};
    for (const e of entries) {
      const metadata = e.metadata as Record<string, unknown> | null;
      const source = (metadata?.source as string) || 'unknown';
      sources[source] = (sources[source] || 0) + 1;
    }

    return {
      avgRelevanceWeight,
      contextBase,
      sources,
      totalEntries: entries.length,
    };
  }

  /**
   * Not private: `KnowledgeContentRetrievalService` (brand/org/personal-scope
   * retrieval, split out to keep this file under the runtime-complexity
   * file-size guard) drives its own similarity searches through this and
   * {@link findSimilarEntries} rather than duplicating the embedding call.
   */
  async generateEmbedding(
    text: string,
    modelIdentifier?: string,
  ): Promise<number[]> {
    return this.measureRetrievalStage('query_embedding', () =>
      this.embeddingProvider.query(text, modelIdentifier),
    );
  }

  /** Active prompt-enhancement bases in the request brand's scope. */
  private async getRelevantContextBases(
    organizationId: string,
    dto: EnhancePromptDto,
  ): Promise<ContextBase[]> {
    const brandId = dto.brandId?.trim() || undefined;
    return this.measureRetrievalStage(
      'scope_validation',
      async () => {
        const rows = await this.prisma.contextBase.findMany({
          where: scopedWhere(
            organizationId,
            buildPromptContextBaseWhere(brandId, dto.contextBaseIds),
          ),
        });

        const types: string[] = [];
        if (dto.useBrandVoice) types.push('brand_voice');
        if (dto.useContentLibrary) types.push('content_library');
        if (dto.useAudience) types.push('audience');

        const filtered = rows.filter((row) => {
          const d = this.getDataRecord(row.data);
          if (!d.isActive) return false;
          if (!isContextBaseInBrandScope(row, brandId)) return false;
          if (types.length > 0 && !types.includes(d.type as string))
            return false;
          return true;
        });

        return this.normalizeContextBases(filtered);
      },
      (result) => result.length,
    );
  }

  private async retrieveRelevantEntries(
    contextBases: ContextBase[],
    query: string,
    limit: number,
    organizationId: string,
    viewerUserId?: string,
  ): Promise<ContextPromptEntry[]> {
    const queryEmbedding = await this.generateEmbedding(query);
    const contextBaseById = new Map(
      contextBases.map((contextBase) => [contextBase.id, contextBase]),
    );
    const entries = await this.findSimilarEntries(
      organizationId,
      contextBases.map((contextBase) => contextBase.id),
      queryEmbedding,
      limit,
      0.7,
      { viewerUserId },
    );

    return entries.map((entry) => {
      const contextBase = contextBaseById.get(entry.contextBaseId);
      return {
        content: entry.content,
        contextBaseId: entry.contextBaseId,
        ...(typeof contextBase?.type === 'string'
          ? { contextBaseType: contextBase.type }
          : {}),
        relevance: entry.similarity,
        source: contextBase?.label ?? 'context',
      };
    });
  }

  /** Not private: see the doc note on {@link generateEmbedding}. */
  async findSimilarEntries(
    organizationId: string,
    contextBaseIds: string[],
    queryEmbedding: number[],
    limit: number,
    minSimilarity: number,
    options: ContextSimilarityQueryOptions = {},
  ): Promise<ContextEntrySimilarityResult[]> {
    if (contextBaseIds.length === 0) return [];

    const rows = await this.querySimilarEntries(
      organizationId,
      contextBaseIds,
      queryEmbedding,
      limit,
      minSimilarity,
      options,
    );

    return this.measureRetrievalStage(
      'result_validation',
      () => {
        return rows.flatMap((row) => {
          if (!row.content) {
            return [];
          }
          const citation = this.toCitation(row);
          return [
            {
              ...(citation ? { citation } : {}),
              content: row.content,
              contextBaseId: row.contextBaseId,
              ...(row.entryId ? { entryId: row.entryId } : {}),
              ...(row.kind ? { kind: row.kind } : {}),
              ...(this.isPlainObject(row.metadata)
                ? { metadata: row.metadata }
                : {}),
              ...(row.observedAt
                ? { observedAt: new Date(row.observedAt).toISOString() }
                : {}),
              ...(row.score === undefined
                ? {}
                : { score: Number(row.score).toFixed(6) }),
              similarity: Number(row.similarity),
            },
          ];
        });
      },
      (result) => result.length,
    );
  }

  /** Citation identity travels with every Knowledge-linked passage. */
  private toCitation(
    row: ContextEntrySimilarityRow,
  ): KnowledgeRetrievalCitation | undefined {
    if (
      !row.knowledgeSourceId ||
      !row.knowledgeSourceVersionId ||
      !row.knowledgeSourceTitle ||
      !isKnowledgeSourceKind(row.knowledgeSourceKind) ||
      !isKnowledgeSourcePurpose(row.knowledgeSourcePurpose)
    ) {
      return undefined;
    }
    return {
      kind: row.knowledgeSourceKind,
      purpose: row.knowledgeSourcePurpose,
      sourceId: row.knowledgeSourceId,
      title: row.knowledgeSourceTitle,
      ...(row.knowledgeSourceUrl ? { url: row.knowledgeSourceUrl } : {}),
      version: Number(row.knowledgeSourceVersion ?? 0),
      versionId: row.knowledgeSourceVersionId,
    };
  }

  /**
   * Small-tenant HNSW recall: iterative_scan keeps scanning after the org
   * filter removes candidates. `set_config(..., is_local := true)` only lasts
   * for this transaction, so it must share a transaction with the similarity
   * query. Older pgvector without the GUC is a no-op.
   */
  private async querySimilarEntries(
    organizationId: string,
    contextBaseIds: string[],
    queryEmbedding: number[],
    limit: number,
    minSimilarity: number,
    options: ContextSimilarityQueryOptions = {},
  ): Promise<ContextEntrySimilarityRow[]> {
    const memoryFilter = await visibleMemoryEntrySql(
      this.prisma,
      organizationId,
    );
    return this.measureRetrievalStage(
      'similarity_sql',
      () => {
        return this.prisma.$transaction(async (tx) => {
          try {
            await tx.$executeRaw(
              Prisma.sql`SELECT set_config('hnsw.iterative_scan', 'relaxed_order', true)`,
            );
          } catch {
            this.logger.debug('hnsw.iterative_scan unavailable');
          }

          return runHandledRawSql('brand-filtered', () =>
            tx.$queryRaw<ContextEntrySimilarityRow[]>(
              buildContextSimilarityQuery(
                organizationId,
                contextBaseIds,
                queryEmbedding,
                limit,
                minSimilarity,
                { ...options, memoryFilter },
              ),
            ),
          );
        });
      },
      (result) => result.length,
    );
  }
}
