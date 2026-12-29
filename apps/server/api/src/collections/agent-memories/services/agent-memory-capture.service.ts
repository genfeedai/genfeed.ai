import type {
  AgentMemoryContentType,
  AgentMemoryKind,
  AgentMemoryScope,
} from '@api/collections/agent-memories/schemas/agent-memory.schema';
import { AgentMemoriesService } from '@api/collections/agent-memories/services/agent-memories.service';
import { BrandMemoryService } from '@api/collections/brand-memory/services/brand-memory.service';
import { AddEntryDto } from '@api/collections/contexts/dto/add-entry.dto';
import type { ContextMemoryCaptureAuthority } from '@api/collections/contexts/interfaces/context-embedding-write.interface';
import { ContextEmbeddingWriteService } from '@api/collections/contexts/services/context-embedding-write.service';
import { ContextsService } from '@api/collections/contexts/services/contexts.service';
import { KnowledgeMemoryScope } from '@genfeedai/contracts';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { ForbiddenException, Injectable } from '@nestjs/common';

const WHITESPACE_RUNS_PATTERN = /\s+/g;

interface CaptureAgentMemoryPayload {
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
  saveToContextMemory?: boolean;
}

@Traced()
@Injectable()
export class AgentMemoryCaptureService {
  constructor(
    private readonly agentMemoriesService: AgentMemoriesService,
    private readonly contextsService: ContextsService,
    private readonly brandMemoryService: BrandMemoryService,
    private readonly loggerService: LoggerService,
    private readonly embeddingWriter: ContextEmbeddingWriteService,
  ) {}

  async capture(
    userId: string,
    organizationId: string,
    payload: CaptureAgentMemoryPayload,
    authority: ContextMemoryCaptureAuthority,
  ): Promise<{
    memory: Awaited<ReturnType<AgentMemoriesService['createMemory']>>;
    wroteBrandInsight: boolean;
    wroteContextMemory: boolean;
  }> {
    if (
      !authority ||
      (authority.origin !== 'ACTOR' && authority.origin !== 'DERIVED_MEMORY')
    ) {
      throw new ForbiddenException(
        'Memory capture requires authenticated or background provenance',
      );
    }
    await this.embeddingWriter.assertCaptureAuthority(
      authority,
      organizationId,
      payload.brandId,
    );
    const shouldWriteBrandInsight =
      Boolean(payload.brandId) &&
      (payload.scope === KnowledgeMemoryScope.BRAND ||
        payload.kind === 'winner' ||
        payload.kind === 'pattern');

    const shouldWriteContextMemory =
      Boolean(payload.brandId) &&
      (payload.scope === KnowledgeMemoryScope.BRAND ||
        payload.saveToContextMemory === true ||
        payload.contentType === 'newsletter' ||
        payload.kind === 'reference' ||
        payload.kind === 'positive_example');

    if (shouldWriteContextMemory) {
      await this.embeddingWriter.assertMemoryCampaign(
        { brandId: payload.brandId, campaignId: payload.campaignId, userId },
        organizationId,
      );
    }
    const memory = await this.agentMemoriesService.createMemory(
      userId,
      organizationId,
      payload,
      { verifyProvenance: authority.origin === 'ACTOR' },
    );

    if (shouldWriteBrandInsight && payload.brandId) {
      await this.brandMemoryService.addInsight(
        organizationId,
        payload.brandId,
        {
          category: payload.kind ?? 'reference',
          confidence: this.normalizeScore(payload.confidence, 0.6),
          createdAt: new Date(),
          insight: payload.summary || this.summarize(payload.content),
          source: payload.sourceType || 'agent-save',
        },
      );
    }

    if (shouldWriteContextMemory && payload.brandId) {
      const contextBaseId = await this.resolveOrCreateBrandContextBase(
        organizationId,
        userId,
        payload.brandId,
      );

      const entry: AddEntryDto = {
        content: payload.content,
        metadata: {
          contentType: payload.contentType ?? 'generic',
          engagementScore:
            typeof payload.performanceSnapshot?.engagementScore === 'number'
              ? payload.performanceSnapshot.engagementScore
              : undefined,
          source: payload.sourceType || 'agent-save',
          sourceId: payload.sourceContentId || String(memory.id),
          sourceUrl: payload.sourceUrl,
          tags: payload.tags,
        },
        relevanceWeight: this.normalizeScore(payload.importance, 0.75),
      };

      await this.contextsService.addEntry(
        contextBaseId,
        entry,
        organizationId,
        undefined,
        authority.origin === 'ACTOR'
          ? {
              origin: 'ACTOR',
              actor: authority.actor,
              sourceMemoryId: String(memory.id),
            }
          : { origin: 'DERIVED_MEMORY', sourceMemoryId: String(memory.id) },
      );
    }

    return {
      memory,
      wroteBrandInsight: shouldWriteBrandInsight,
      wroteContextMemory: shouldWriteContextMemory,
    };
  }

  private async resolveOrCreateBrandContextBase(
    organizationId: string,
    userId: string,
    brandId: string,
  ): Promise<string> {
    const { docs } = await this.contextsService.findAll(
      organizationId,
      { category: 'content_library', isActive: true, sourceBrandId: brandId },
      { limit: 1, page: 1 },
    );
    const matching = docs[0];

    if (matching?.id) {
      return String(matching.id);
    }

    const created = await this.contextsService.create(
      {
        description:
          'Saved examples, references, and winning content captured from the agent.',
        label: 'Saved Content Memory',
        source: 'manual',
        sourceBrand: brandId,
        type: 'content_library',
      },
      organizationId,
      userId,
    );

    this.loggerService.log('Created content memory context base', {
      brandId,
      contextBaseId: String(created.id),
      organizationId,
    });

    return String(created.id);
  }

  private normalizeScore(value: number | undefined, fallback: number): number {
    if (typeof value !== 'number' || Number.isNaN(value)) {
      return fallback;
    }

    return Math.max(0, Math.min(1, value));
  }

  private summarize(content: string): string {
    const trimmed = content.trim().replace(WHITESPACE_RUNS_PATTERN, ' ');
    if (trimmed.length <= 220) {
      return trimmed;
    }

    return `${trimmed.slice(0, 217)}...`;
  }
}
