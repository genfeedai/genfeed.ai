import { BrandAccessService } from '@api/authorization/brand-access/brand-access.service';
import { KnowledgeEmbeddingCompletionService } from '@api/collections/contexts/services/knowledge-embedding-completion.service';
import { KnowledgeRecordsService } from '@api/collections/contexts/services/knowledge-records.service';
import { KnowledgeTranscriptIngestService } from '@api/collections/contexts/services/knowledge-transcript-ingest.service';
import {
  extractSourceText,
  KNOWLEDGE_SOURCE_MAX_BYTES,
} from '@api/collections/contexts/utils/extract-source-text.util';
import {
  isKnowledgeMemoryScope,
  isKnowledgeSourceKind,
  isKnowledgeSourcePurpose,
  KNOWLEDGE_BASE_PURPOSE,
  KNOWLEDGE_SOURCE_CHUNK_KIND,
} from '@api/collections/contexts/utils/knowledge-source.util';
import { chunkTranscriptCues } from '@api/collections/contexts/utils/knowledge-transcript.util';
import {
  denyKnowledgeWork,
  refreshKnowledgeWorkflowActor,
} from '@api/collections/contexts/utils/knowledge-workflow-actor.util';
import { chunkText } from '@api/collections/contexts/utils/text-chunker.util';
import { MAX_FOR_EACH_ITEMS } from '@api/collections/workflows/system-workflow-for-each.util';
import { scopedWhere } from '@api/index';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { isCloudDeployment } from '@genfeedai/config';
import {
  KnowledgeBaseCategory,
  KnowledgeCaptureRequestStatus,
  KnowledgeMemoryScope,
  KnowledgeProcessingState,
  KnowledgeRefreshRunStatus,
  KnowledgeRetentionState,
  KnowledgeSourceKind,
  KnowledgeSourcePurpose,
  KnowledgeSourceSyncState,
  KnowledgeTranscriptState,
} from '@genfeedai/contracts';
import type {
  KnowledgeSourceBackfillWorkflowInput,
  KnowledgeSourceCapturePayload,
  KnowledgeSourceIngestWorkflowInput,
} from '@genfeedai/contracts/interfaces';
import type { KnowledgeWorkflowInitiatingActor } from '@genfeedai/contracts/interfaces/automation/content-delivery-workflow.interface';
import { Prisma } from '@genfeedai/prisma';
import { Traced } from '@libs/tracing/traced';
import { Injectable, Optional } from '@nestjs/common';

const LINE_BREAK_PATTERN = /\r?\n/;

type KnowledgeSourceIngestStatus =
  | 'queued'
  | 'completed'
  | 'failed'
  | 'skipped'
  | 'unsupported';

export interface KnowledgeSourceIngestResult {
  chunkCount: number;
  sourceId: string;
  status: KnowledgeSourceIngestStatus;
  versionId: string;
}

export interface KnowledgeSourceIngestSource {
  brandId?: string;
  id: string;
  kind: KnowledgeSourceKind;
  purpose: KnowledgeSourcePurpose;
  scope: KnowledgeMemoryScope;
  title: string;
  userId: string;
}

interface KnowledgeSourceIngestVersion {
  id: string;
  isCurrent: boolean;
  isTranscriptGenerationAllowed?: boolean;
  referenceUrl?: string;
  text?: string;
  transcriptUrl?: string;
  version: number;
}

export interface KnowledgeSourceIngestState {
  embeddingManifestId?: string;
  initiatingActor?: KnowledgeWorkflowInitiatingActor;
  chunks?: string[];
  extracted?: {
    endMs?: number;
    etag?: string;
    lastModified?: string;
    mediaUrl?: string;
    mimeType?: string;
    notModified?: boolean;
    startMs?: number;
    text: string;
  };
  extractedCues?: Array<{ endMs: number; startMs: number; text: string }>;
  /** Safe reason recorded when the version cannot be ingested. */
  failure?: string;
  organizationId: string;
  source?: KnowledgeSourceIngestSource;
  sourceId: string;
  status: 'failed' | 'ready' | 'skipped' | 'unsupported';
  version?: KnowledgeSourceIngestVersion;
  versionId: string;
}

export interface KnowledgeSourceBackfillScanResult {
  queued: KnowledgeSourceIngestWorkflowInput[];
}

const KNOWLEDGE_MAX_FAILURE_REASON_LENGTH = 500;
const KNOWLEDGE_CONTEXT_BASE_TYPE = 'knowledge';

const FETCHED_CATEGORY_BY_KIND: Partial<
  Record<KnowledgeSourceKind, KnowledgeBaseCategory>
> = {
  [KnowledgeSourceKind.AUDIO]: KnowledgeBaseCategory.AUDIO,
  [KnowledgeSourceKind.DOCUMENT]: KnowledgeBaseCategory.DOCUMENT,
  [KnowledgeSourceKind.FILE]: KnowledgeBaseCategory.DOCUMENT,
  [KnowledgeSourceKind.RSS]: KnowledgeBaseCategory.RSS,
  [KnowledgeSourceKind.URL]: KnowledgeBaseCategory.URL,
  [KnowledgeSourceKind.VIDEO]: KnowledgeBaseCategory.VIDEO,
};

export function isIngestibleKnowledgeSourceKind(
  kind: KnowledgeSourceKind,
): boolean {
  return kind === KnowledgeSourceKind.TEXT || kind in FETCHED_CATEGORY_BY_KIND;
}

/** Keep failure reasons short, single-line and free of captured content. */
export function toSafeFailureReason(error: unknown): string {
  const message =
    error instanceof Error ? error.message : String(error ?? 'Unknown error');
  const firstLine =
    message.split(LINE_BREAK_PATTERN, 1)[0]?.trim() || 'Unknown error';
  return firstLine.slice(0, KNOWLEDGE_MAX_FAILURE_REASON_LENGTH);
}

function readPayload(value: unknown): KnowledgeSourceCapturePayload {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return {};
  }
  const record = value as Record<string, unknown>;
  return {
    ...(typeof record.referenceUrl === 'string' && record.referenceUrl
      ? { referenceUrl: record.referenceUrl }
      : {}),
    ...(typeof record.text === 'string' && record.text.trim()
      ? { text: record.text }
      : typeof record.extractedText === 'string' && record.extractedText.trim()
        ? { text: record.extractedText }
        : {}),
    ...(typeof record.transcriptUrl === 'string' && record.transcriptUrl
      ? { transcriptUrl: record.transcriptUrl }
      : {}),
    ...(record.isTranscriptGenerationAllowed === true
      ? { isTranscriptGenerationAllowed: true }
      : {}),
  };
}

@Traced()
@Injectable()
export class KnowledgeSourceIngestService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly brandAccessService: BrandAccessService,
    private readonly records: KnowledgeRecordsService,
    private readonly embeddingCompletion: KnowledgeEmbeddingCompletionService,
    @Optional() private readonly transcripts?: KnowledgeTranscriptIngestService,
  ) {}

  private async sourceOwnership(
    actor: KnowledgeWorkflowInitiatingActor | undefined,
    organizationId: string,
    tx: Prisma.TransactionClient = this.prisma,
  ): Promise<Prisma.KnowledgeSourceWhereInput> {
    if (!actor && !isCloudDeployment())
      return { organizationId, isDeleted: false };
    if (!actor) denyKnowledgeWork();
    const where = await this.brandAccessService.predicate(actor, tx);
    return {
      organizationId,
      isDeleted: false,
      organization: { isDeleted: false },
      OR: [
        { scope: KnowledgeMemoryScope.ORG, brandId: null },
        {
          scope: KnowledgeMemoryScope.PERSONAL,
          brandId: null,
          userId: actor.userId,
        },
        { scope: KnowledgeMemoryScope.BRAND, brand: { is: where } },
      ],
    };
  }

  private async assertInitiator(
    state: KnowledgeSourceIngestState,
    _brandId?: string,
    tx: Prisma.TransactionClient = this.prisma,
  ): Promise<void> {
    const actor = await refreshKnowledgeWorkflowActor(
      tx,
      this.brandAccessService,
      state.initiatingActor,
      state.organizationId,
    );
    state.initiatingActor = actor;
    if (!isCloudDeployment()) return;
    const version = await tx.knowledgeSourceVersion.findFirst({
      where: {
        id: state.versionId,
        sourceId: state.sourceId,
        organizationId: state.organizationId,
        isDeleted: false,
        source: {
          is: await this.sourceOwnership(actor, state.organizationId, tx),
        },
      },
      select: { id: true },
    });
    if (!version) denyKnowledgeWork();
  }

  async loadSource(
    request: KnowledgeSourceIngestWorkflowInput,
  ): Promise<KnowledgeSourceIngestState> {
    const base: KnowledgeSourceIngestState = {
      organizationId: request.organizationId,
      initiatingActor: await refreshKnowledgeWorkflowActor(
        this.prisma,
        this.brandAccessService,
        request.initiatingActor,
        request.organizationId,
      ),
      sourceId: request.sourceId,
      status: 'skipped',
      versionId: request.versionId,
    };
    const row = await this.prisma.knowledgeSourceVersion.findFirst({
      where: {
        id: request.versionId,
        sourceId: request.sourceId,
        organizationId: request.organizationId,
        isDeleted: false,
        source: {
          is: await this.sourceOwnership(
            base.initiatingActor,
            request.organizationId,
          ),
        },
      },
      include: {
        source: {
          select: {
            brandId: true,
            id: true,
            kind: true,
            purpose: true,
            scope: true,
            title: true,
            userId: true,
          },
        },
      },
    });
    const isRefreshCandidate = Boolean(
      row &&
        !row.isCurrent &&
        row.retentionState === KnowledgeRetentionState.RETAINED &&
        (row.processingState === KnowledgeProcessingState.QUEUED ||
          row.processingState === KnowledgeProcessingState.PROCESSING),
    );
    if (
      !row ||
      row.retentionState !== KnowledgeRetentionState.RETAINED ||
      (!row.isCurrent && !isRefreshCandidate)
    ) {
      return base;
    }
    await this.assertInitiator(base, row.source.brandId ?? undefined);
    const payload = readPayload(row.payload);
    // Prisma enums are string unions; the shared contracts enums carry the
    // same persisted labels, so the guards narrow without a cast.
    if (
      !isKnowledgeSourceKind(row.source.kind) ||
      !isKnowledgeSourcePurpose(row.source.purpose) ||
      !isKnowledgeMemoryScope(row.source.scope)
    ) {
      return base;
    }
    const source: KnowledgeSourceIngestSource = {
      ...(row.source.brandId ? { brandId: row.source.brandId } : {}),
      id: row.source.id,
      kind: row.source.kind,
      purpose: row.source.purpose,
      scope: row.source.scope,
      title: row.source.title,
      userId: row.source.userId,
    };
    const version: KnowledgeSourceIngestVersion = {
      id: row.id,
      isCurrent: row.isCurrent,
      ...payload,
      version: row.version,
    };
    if (!isIngestibleKnowledgeSourceKind(source.kind)) {
      return {
        ...base,
        failure: `${source.kind} sources are not ingested yet`,
        source,
        status: 'unsupported',
        version,
      };
    }
    const hasContent =
      source.kind === KnowledgeSourceKind.TEXT
        ? Boolean(payload.text)
        : Boolean(payload.referenceUrl);
    if (!hasContent) {
      return {
        ...base,
        failure:
          source.kind === KnowledgeSourceKind.TEXT
            ? 'Source is missing captured text'
            : 'Source is missing a reference URL',
        source,
        status: 'failed',
        version,
      };
    }
    return { ...base, source, status: 'ready', version };
  }

  async markSource(
    state: KnowledgeSourceIngestState,
  ): Promise<KnowledgeSourceIngestState> {
    await this.assertInitiator(state, state.source?.brandId);
    if (!state.source || state.status === 'skipped') return state;
    if (state.status === 'ready') {
      await this.writeProcessingState(
        state,
        KnowledgeProcessingState.PROCESSING,
      );
      return state;
    }
    await this.writeProcessingState(
      state,
      KnowledgeProcessingState.FAILED,
      state.failure ?? 'Source cannot be ingested',
    );
    return state;
  }

  async extractSource(
    state: KnowledgeSourceIngestState,
  ): Promise<KnowledgeSourceIngestState> {
    await this.assertInitiator(state, state.source?.brandId);
    if (state.status !== 'ready' || !state.source || !state.version) {
      return state;
    }
    if (state.source.kind === KnowledgeSourceKind.TEXT) {
      const text = state.version.text ?? '';
      if (Buffer.byteLength(text) > KNOWLEDGE_SOURCE_MAX_BYTES) {
        throw new Error(
          `Source exceeds the ${KNOWLEDGE_SOURCE_MAX_BYTES} byte ingest limit`,
        );
      }
      return { ...state, extracted: { mimeType: 'text/plain', text } };
    }
    const category = FETCHED_CATEGORY_BY_KIND[state.source.kind];
    if (!category || !state.version.referenceUrl) {
      throw new Error('Source is missing a reference URL');
    }
    if (
      state.version.text &&
      state.source.kind !== KnowledgeSourceKind.AUDIO &&
      state.source.kind !== KnowledgeSourceKind.VIDEO
    ) {
      return {
        ...state,
        extracted: { mimeType: 'text/plain', text: state.version.text },
      };
    }
    if (
      (state.source.kind === KnowledgeSourceKind.AUDIO ||
        state.source.kind === KnowledgeSourceKind.VIDEO) &&
      this.transcripts
    ) {
      try {
        const transcript = await this.transcripts.resolve({
          kind: state.source.kind,
          organizationId: state.organizationId,
          payload: {
            isTranscriptGenerationAllowed:
              state.version.isTranscriptGenerationAllowed,
            referenceUrl: state.version.referenceUrl,
            transcriptUrl: state.version.transcriptUrl,
          },
          referenceUrl: state.version.referenceUrl,
          sourceId: state.source.id,
          userId: state.source.userId,
          versionId: state.version.id,
        });
        return {
          ...state,
          extracted: {
            mediaUrl: transcript.mediaUrl,
            mimeType: transcript.mimeType,
            text: transcript.text,
          },
          extractedCues: transcript.cues,
        };
      } catch (error: unknown) {
        const transcriptState =
          error &&
          typeof error === 'object' &&
          'transcriptState' in error &&
          typeof error.transcriptState === 'string'
            ? error.transcriptState
            : KnowledgeTranscriptState.UNAVAILABLE;
        await this.prisma.knowledgeSourceVersion.updateMany({
          where: scopedWhere(state.organizationId, {
            id: state.versionId,
            sourceId: state.sourceId,
          }),
          data: { transcriptState },
        });
        throw error;
      }
    }
    const extracted = await extractSourceText({
      category,
      referenceUrl: state.version.referenceUrl,
    });
    return { ...state, extracted };
  }

  async chunkSource(
    state: KnowledgeSourceIngestState,
  ): Promise<KnowledgeSourceIngestState> {
    await this.assertInitiator(state, state.source?.brandId);
    if (!state.extracted) return state;
    if (state.extractedCues && state.extractedCues.length > 0) {
      const chunks = chunkTranscriptCues(state.extractedCues, chunkText);
      return {
        ...state,
        chunks: chunks.map((chunk) => chunk.text),
        extractedCues: chunks,
      };
    }
    return { ...state, chunks: chunkText(state.extracted.text) };
  }

  async replaceChunks(
    state: KnowledgeSourceIngestState,
    admissionExecutionId: string,
  ): Promise<KnowledgeSourceIngestState> {
    if (!state.source || !state.version || !state.extracted || !state.chunks)
      return state;
    await this.assertInitiator(state, state.source.brandId);
    if (!state.initiatingActor) denyKnowledgeWork();
    const contextBaseId = await this.ensureContextBase(
      state.organizationId,
      state.source,
    );
    const manifest = await this.embeddingCompletion.stage({
      organizationId: state.organizationId,
      sourceId: state.source.id,
      versionId: state.version.id,
      contextBaseId,
      admissionExecutionId,
      initiatingActor: state.initiatingActor,
      observedValidators: {
        ...(state.extracted.etag !== undefined
          ? { etag: state.extracted.etag }
          : {}),
        ...(state.extracted.lastModified !== undefined
          ? { lastModified: state.extracted.lastModified }
          : {}),
      },
      chunks: state.chunks.map((content, chunkIndex) => {
        const cue = state.extractedCues?.[chunkIndex];
        return {
          content,
          metadata: {
            chunkIndex,
            kind: KNOWLEDGE_SOURCE_CHUNK_KIND,
            ...(state.extracted?.mimeType
              ? { mimeType: state.extracted.mimeType }
              : {}),
            purpose: state.source?.purpose,
            ...(state.version?.referenceUrl
              ? { referenceUrl: state.version.referenceUrl }
              : {}),
            ...(cue
              ? {
                  endMs: cue.endMs,
                  mediaUrl:
                    state.extracted?.mediaUrl ?? state.version?.referenceUrl,
                  startMs: cue.startMs,
                }
              : {}),
            source: 'knowledge-source',
            sourceId: state.source?.id,
            sourceKind: state.source?.kind,
            sourceTitle: state.source?.title,
            versionId: state.version?.id,
          },
        };
      }),
    });
    return { ...state, embeddingManifestId: manifest.id };
  }

  async finalizeSource(
    state: KnowledgeSourceIngestState | undefined,
    error?: string,
  ): Promise<KnowledgeSourceIngestResult> {
    if (state) await this.assertInitiator(state, state.source?.brandId);
    if (!state?.source) {
      return {
        chunkCount: 0,
        sourceId: state?.sourceId ?? '',
        status: 'skipped',
        versionId: state?.versionId ?? '',
      };
    }
    // Only a run whose version is still current owns the capture ledger; a
    // run superseded mid-flight leaves it to the version that replaced it.
    const isStillCurrent =
      state.version?.isCurrent === true && (await this.isVersionCurrent(state));
    if (state.status !== 'ready') {
      if (isStillCurrent) {
        await this.settleCaptureRequests(
          state,
          KnowledgeCaptureRequestStatus.FAILED,
          state.failure ?? 'Source cannot be ingested',
        );
      }
      return {
        chunkCount: 0,
        sourceId: state.sourceId,
        status: state.status,
        versionId: state.versionId,
      };
    }
    if (error) {
      const staged = await this.prisma.knowledgeEmbeddingManifest.findFirst({
        where: {
          organizationId: state.organizationId,
          sourceId: state.sourceId,
          versionId: state.versionId,
          isDeleted: false,
        },
        orderBy: { generation: 'desc' },
        select: { expectedChunkCount: true },
      });
      if (staged) {
        const status = await this.embeddingCompletion.complete(
          state.organizationId,
          state.sourceId,
          state.versionId,
          state.embeddingManifestId,
        );
        return {
          chunkCount: state.chunks?.length ?? staged.expectedChunkCount,
          sourceId: state.sourceId,
          status,
          versionId: state.versionId,
        };
      }
      await this.writeProcessingState(
        state,
        KnowledgeProcessingState.FAILED,
        toSafeFailureReason(error),
      );
      if (state.version && !state.version.isCurrent) {
        await this.failRefreshCandidate(state, toSafeFailureReason(error));
      } else if (isStillCurrent) {
        await this.settleCaptureRequests(
          state,
          KnowledgeCaptureRequestStatus.FAILED,
          toSafeFailureReason(error),
        );
      }
      return {
        chunkCount: 0,
        sourceId: state.sourceId,
        status: 'failed',
        versionId: state.versionId,
      };
    }
    const status = await this.embeddingCompletion.complete(
      state.organizationId,
      state.sourceId,
      state.versionId,
      state.embeddingManifestId,
    );
    return {
      chunkCount: state.chunks?.length ?? 0,
      sourceId: state.sourceId,
      status,
      versionId: state.versionId,
    };
  }

  private async failRefreshCandidate(
    state: KnowledgeSourceIngestState,
    error: string,
  ): Promise<void> {
    const now = new Date();
    await this.prisma.$transaction(async (tx) => {
      await this.assertInitiator(state, state.source?.brandId, tx);
      await this.writeFailedRefreshRun(tx, state, now, error);
      await tx.knowledgeCaptureRequest.updateMany({
        where: scopedWhere(state.organizationId, {
          sourceId: state.sourceId,
          status: KnowledgeCaptureRequestStatus.QUEUED,
        }),
        data: { error, status: KnowledgeCaptureRequestStatus.FAILED },
      });
    });
  }

  private async writeFailedRefreshRun(
    tx: Prisma.TransactionClient,
    state: KnowledgeSourceIngestState,
    now: Date,
    error: string,
  ): Promise<void> {
    const source = await tx.knowledgeSource.findFirst({
      where: scopedWhere(state.organizationId, { id: state.sourceId }),
      select: {
        consecutiveFailures: true,
        firstFailureAt: true,
        gracePeriodMinutes: true,
        kind: true,
        refreshIntervalMinutes: true,
        staleAt: true,
      },
    });
    const consecutiveFailures = (source?.consecutiveFailures ?? 0) + 1;
    const firstFailureAt = source?.firstFailureAt ?? now;
    const graceMinutes = source?.gracePeriodMinutes ?? 10_080;
    const isStale =
      consecutiveFailures >= 2 &&
      now.getTime() - firstFailureAt.getTime() >= graceMinutes * 60_000;
    const backoffMinutes = Math.min(
      [15, 30, 60, 120][Math.min(consecutiveFailures - 1, 3)] ?? 120,
      source?.refreshIntervalMinutes ??
        (source?.kind === KnowledgeSourceKind.RSS ? 60 : 1_440),
    );
    await tx.knowledgeSourceRefreshRun.updateMany({
      where: scopedWhere(state.organizationId, {
        candidateVersionId: state.versionId,
        sourceId: state.sourceId,
        status: {
          in: [
            KnowledgeRefreshRunStatus.QUEUED,
            KnowledgeRefreshRunStatus.PROCESSING,
          ],
        },
      }),
      data: {
        completedAt: now,
        error,
        nextAttemptAt: new Date(now.getTime() + backoffMinutes * 60_000),
        status: KnowledgeRefreshRunStatus.FAILED,
      },
    });
    await tx.knowledgeSource.updateMany({
      where: scopedWhere(state.organizationId, { id: state.sourceId }),
      data: {
        consecutiveFailures,
        firstFailureAt,
        lastCheckedAt: now,
        lastSyncError: error,
        nextCheckAt: new Date(now.getTime() + backoffMinutes * 60_000),
        staleAt: isStale ? now : source?.staleAt,
        syncState: isStale
          ? KnowledgeSourceSyncState.STALE
          : KnowledgeSourceSyncState.FAILED,
      },
    });
  }

  async scanForBackfill(
    input: KnowledgeSourceBackfillWorkflowInput,
  ): Promise<KnowledgeSourceBackfillScanResult> {
    const initiatingActor = await refreshKnowledgeWorkflowActor(
      this.prisma,
      this.brandAccessService,
      input.initiatingActor,
      input.organizationId,
    );
    if (initiatingActor) await this.records.assertCanBackfill(initiatingActor);
    const rows = await this.prisma.knowledgeSourceVersion.findMany({
      where: {
        organizationId: input.organizationId,
        isDeleted: false,
        isCurrent: true,
        retentionState: KnowledgeRetentionState.RETAINED,
        processingState: {
          in: [
            KnowledgeProcessingState.QUEUED,
            KnowledgeProcessingState.PROCESSING,
            KnowledgeProcessingState.FAILED,
          ],
        },
        source: {
          is: await this.sourceOwnership(initiatingActor, input.organizationId),
        },
      },
      select: { id: true, sourceId: true },
      // An attempt moves a version to the end, so one that keeps failing does
      // not hold back the versions a single run has no room for.
      orderBy: { updatedAt: 'asc' },
      take: MAX_FOR_EACH_ITEMS,
    });
    return {
      queued: rows.map((row) => ({
        organizationId: input.organizationId,
        initiatingActor,
        sourceId: row.sourceId,
        versionId: row.id,
      })),
    };
  }

  /**
   * Chunks live in one context base per Knowledge scope (brand, organization
   * or personal) so brand retrieval keeps selecting bases by brand while the
   * version link carries per-source eligibility. Creation serializes on an
   * advisory lock so concurrent first ingests share one base.
   */
  private async ensureContextBase(
    organizationId: string,
    source: KnowledgeSourceIngestSource,
  ): Promise<string> {
    const brandId =
      source.scope === KnowledgeMemoryScope.BRAND
        ? (source.brandId ?? null)
        : null;
    const createdById =
      source.scope === KnowledgeMemoryScope.PERSONAL ? source.userId : null;
    const where = scopedWhere(organizationId, {
      AND: [
        { data: { equals: KNOWLEDGE_BASE_PURPOSE, path: ['purpose'] } },
        { data: { equals: source.scope, path: ['knowledgeScope'] } },
      ],
      sourceBrandId: brandId,
      ...(createdById ? { createdById } : {}),
    });
    const existing = await this.prisma.contextBase.findFirst({
      select: { id: true },
      where,
    });
    if (existing) return existing.id;
    return this.prisma.$transaction(async (tx) => {
      const key = JSON.stringify([
        organizationId,
        source.scope,
        brandId,
        createdById,
      ]);
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))::text`;
      const locked = await tx.contextBase.findFirst({
        select: { id: true },
        where,
      });
      if (locked) return locked.id;
      const created = await tx.contextBase.create({
        data: {
          ...(createdById ? { createdById } : {}),
          ...(brandId ? { sourceBrandId: brandId } : {}),
          data: {
            category: KNOWLEDGE_CONTEXT_BASE_TYPE,
            entryCount: 0,
            isActive: true,
            knowledgeScope: source.scope,
            label: 'Knowledge',
            purpose: KNOWLEDGE_BASE_PURPOSE,
            source: 'knowledge',
            type: KNOWLEDGE_CONTEXT_BASE_TYPE,
            usageCount: 0,
          } satisfies Prisma.InputJsonObject,
          organizationId,
        },
        select: { id: true },
      });
      return created.id;
    });
  }

  private async isVersionCurrent(
    state: KnowledgeSourceIngestState,
  ): Promise<boolean> {
    const live = await this.prisma.knowledgeSourceVersion.findFirst({
      where: scopedWhere(state.organizationId, {
        id: state.versionId,
        sourceId: state.sourceId,
      }),
      select: { isCurrent: true },
    });
    return live?.isCurrent === true;
  }

  /**
   * Settle the capture requests that led to this current-version ingest, so
   * only later refresh-mode requests are still queued when a refresh
   * candidate succeeds or fails.
   */
  private async settleCaptureRequests(
    state: KnowledgeSourceIngestState,
    status: Exclude<
      KnowledgeCaptureRequestStatus,
      KnowledgeCaptureRequestStatus.QUEUED
    >,
    error?: string,
  ): Promise<void> {
    await this.assertInitiator(state, state.source?.brandId);
    await this.prisma.knowledgeCaptureRequest.updateMany({
      where: scopedWhere(state.organizationId, {
        sourceId: state.sourceId,
        status: KnowledgeCaptureRequestStatus.QUEUED,
      }),
      data:
        status === KnowledgeCaptureRequestStatus.FAILED
          ? { error, status }
          : { status },
    });
  }

  private async writeProcessingState(
    state: KnowledgeSourceIngestState,
    processingState: KnowledgeProcessingState,
    processingError?: string,
  ): Promise<void> {
    await this.assertInitiator(state, state.source?.brandId);
    await this.prisma.knowledgeSourceVersion.updateMany({
      where: {
        id: state.versionId,
        sourceId: state.sourceId,
        organizationId: state.organizationId,
        isDeleted: false,
      },
      data: {
        processingState,
        processingError:
          processingState === KnowledgeProcessingState.FAILED
            ? (processingError ?? 'Ingestion failed')
            : null,
      },
    });
  }
}
