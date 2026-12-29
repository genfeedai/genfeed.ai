import type { AgentMessageDocument } from '@api/collections/agent-messages/schemas/agent-message.schema';
import { buildAgentMessageBrandWhere } from '@api/collections/agent-messages/utils/agent-message-brand.util';
import {
  buildAgentMessageCursorWhere,
  decodeAgentMessageCursor,
  encodeAgentMessageCursor,
} from '@api/collections/agent-messages/utils/agent-message-cursor.util';
import type { AgentReplySettlement } from '@api/collections/credits/services/credit-agent-round.util';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import {
  AgentArtifactReferenceService,
  type AgentArtifactReferenceTelemetryContext,
  scopedWhere,
} from '@api/index';
import { lockActiveAgentRun } from '@api/services/agent-orchestrator/utils/agent-model-request.util';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { BaseService } from '@api/shared/services/base/base.service';
import {
  type AuthorizedAgentArtifactWrite,
  authorizeAgentArtifactWrite,
} from '@api/shared/utils/agent-artifact-reference-write.util';
import { AgentMessageRole } from '@genfeedai/contracts';
import type {
  AgentArtifactReference,
  ResolvedAgentArtifactReference,
} from '@genfeedai/contracts/interfaces';
import type { Prisma } from '@genfeedai/prisma';
import { LoggerService } from '@libs/logger/logger.service';
import type { BrandLimit } from '@libs/prisma/brand-limit.context';
import { Traced } from '@libs/tracing/traced';
import { ConflictException, HttpException, Injectable } from '@nestjs/common';

type BranchCutoff = Pick<AgentMessageDocument, 'createdAt' | 'id'>;

export interface AddMessageDto {
  /** Serialize a model reply with Stop on the execution that produced it. */
  activeRunId?: string;
  /** Stable server identity for idempotent queue redelivery. */
  id?: string;
  room: string;
  organizationId: string;
  userId: string;
  brandId?: string;
  role: AgentMessageRole;
  content?: string;
  toolCallId?: string;
  toolCalls?: Array<{
    toolName: string;
    parameters?: Record<string, unknown>;
    result?: Record<string, unknown>;
    status?: string;
    creditsUsed?: number;
    durationMs?: number;
    error?: string;
  }>;
  metadata?: Record<string, unknown>;
  artifactReferences?: AgentArtifactReference[];
  artifactVersionPinIds?: string[];
}

type AgentMessagePageOptions = {
  /**
   * Narrows the read to messages that carry no brand or one of these brands.
   * Omitted means every brand. Applied in the query, so every page of a
   * paginated read follows the same rule.
   */
  brandIds?: string[];
  cursor?: string;
  limit?: number;
  page?: number;
};

/**
 * Keyset-paginated window over a thread's messages, newest-first. `hasMore`
 * / `nextCursor` tell the caller whether an older page exists and how to
 * fetch it; `nextCursor` is `null` once the thread is exhausted.
 */
export interface AgentMessagePage {
  docs: AgentMessageDocument[];
  hasMore: boolean;
  nextCursor: string | null;
}

const DEFAULT_AGENT_MESSAGE_LIMIT = 50;
const MAX_AGENT_MESSAGE_LIMIT = 100;
const DEFAULT_AGENT_MESSAGE_BACKLOG_LIMIT = 500;

function dedupeArtifactReferences(
  references: AgentArtifactReference[],
): AgentArtifactReference[] {
  const unique = new Map<string, AgentArtifactReference>();
  for (const reference of references) {
    unique.set(`${reference.kind}:${reference.recordId}`, reference);
  }
  return [...unique.values()];
}

@Traced()
@Injectable()
export class AgentMessagesService extends BaseService<
  AgentMessageDocument,
  Partial<AgentMessageDocument>,
  Partial<AgentMessageDocument>,
  Prisma.AgentMessageWhereInput
> {
  constructor(
    public readonly prisma: PrismaService,
    public readonly logger: LoggerService,
    private readonly agentArtifactReferenceService: AgentArtifactReferenceService,
  ) {
    super(prisma, 'agentMessage', logger);
  }

  /**
   * A run can replace a draft it made earlier in the same turn, which deletes
   * the first one. Its reply then links only what is left. Every other link
   * still has to pass the authorization below.
   */
  private async withoutDeletedPosts(
    dto: AddMessageDto,
  ): Promise<AddMessageDto> {
    const inMetadata = dto.metadata?.artifactReferences;
    const metadataLinks: AgentArtifactReference[] = Array.isArray(inMetadata)
      ? inMetadata
      : [];
    const postIds = [...(dto.artifactReferences ?? []), ...metadataLinks]
      .filter((link) => link?.kind === 'post')
      .map((link) => link.recordId);
    if (dto.role !== AgentMessageRole.ASSISTANT || !postIds.length) return dto;

    const deleted = await this.prisma.post.findMany({
      select: { id: true },
      where: scopedWhere(dto.organizationId, {
        ...(dto.brandId ? { brandId: dto.brandId } : {}),
        id: { in: postIds },
        isDeleted: true,
      }),
    });
    if (!deleted.length) return dto;

    const deletedIds = new Set(deleted.map((post) => post.id));
    const isLeft = (link: AgentArtifactReference) =>
      link?.kind !== 'post' || !deletedIds.has(link.recordId);
    return {
      ...dto,
      ...(dto.artifactReferences
        ? { artifactReferences: dto.artifactReferences.filter(isLeft) }
        : {}),
      ...(metadataLinks.length
        ? {
            metadata: {
              ...dto.metadata,
              artifactReferences: metadataLinks.filter(isLeft),
            },
          }
        : {}),
    };
  }

  private async prepareMessageData(message: AddMessageDto) {
    const dto = await this.withoutDeletedPosts(message);
    const { room, activeRunId, ...rest } = dto;
    const artifactWrite = await authorizeAgentArtifactWrite({
      authorizer: this.agentArtifactReferenceService,
      inputs: [dto],
      readContext: {
        ...(dto.brandId ? { brandId: dto.brandId } : {}),
        organizationId: dto.organizationId,
      },
    });
    const metadataReferences =
      await this.agentArtifactReferenceService.resolveReferencesFromMetadata(
        dto.metadata,
        {
          ...(dto.brandId ? { brandId: dto.brandId } : {}),
          organizationId: dto.organizationId,
        },
      );

    const messageData = {
      ...rest,
      ...artifactWrite,
      artifactReferences: dedupeArtifactReferences([
        ...artifactWrite.artifactReferences,
        ...metadataReferences,
      ]),
      threadId: room,
      isDeleted: false,
      isLegacyArtifactReferenceEligible: false,
    } as unknown as Partial<AgentMessageDocument>;

    return { activeRunId, messageData, metadata: dto.metadata };
  }

  /** Authorize artifacts before taking the execution and wallet locks. */
  async prepareReplyWrite(
    dto: AddMessageDto,
    id: string,
  ): Promise<AgentReplySettlement['write']> {
    const { messageData, metadata } = await this.prepareMessageData(dto);
    return async (tx, creditsRemaining) => {
      const data = this.normalizeData({
        ...messageData,
        id,
        metadata: { ...metadata, creditsRemaining },
      }) as Prisma.AgentMessageUncheckedCreateInput;
      // The reservation is stable across concurrent deliveries of this round.
      const inserted = await tx.agentMessage.createMany({
        data: [data],
        skipDuplicates: true,
      });
      if (inserted.count) return;
      const saved = await tx.agentMessage.findFirst({
        where: scopedWhere(dto.organizationId, {
          id,
          threadId: dto.room,
          role: dto.role,
        }),
        select: { id: true },
      });
      if (!saved)
        throw new ConflictException('Agent message id is already in use');
    };
  }

  async addMessage(dto: AddMessageDto): Promise<AgentMessageDocument> {
    const { activeRunId, messageData } = await this.prepareMessageData(dto);
    if (activeRunId) {
      // Stop and reply creation race on the same row. Recording activity on
      // a live run holds its lock until the assistant message is committed.
      return this.prisma.$transaction(async (tx) => {
        await lockActiveAgentRun(tx, dto.organizationId, activeRunId);
        const saved = await tx.agentMessage.create({
          data: this.normalizeData(
            messageData,
          ) as Prisma.AgentMessageUncheckedCreateInput,
        });
        return this.normalizeDocument(saved);
      });
    }

    if (dto.id) {
      // Insert-if-absent as one statement (ON CONFLICT DO NOTHING). An upsert
      // keyed on `id` plus other filters is not a single statement: two
      // writers of one id both miss the row, and the second insert fails.
      await this.prisma.agentMessage.createMany({
        data: [messageData as Prisma.AgentMessageCreateManyInput],
        skipDuplicates: true,
      });
      const stored = await this.prisma.agentMessage.findFirst({
        where: scopedWhere(dto.organizationId, { id: dto.id }),
      });
      if (!stored) {
        // The id is taken by a deleted message or one of another organization.
        throw new ConflictException('Agent message id is already in use');
      }
      return stored as AgentMessageDocument;
    }

    return this.create(messageData);
  }

  async resolveMessageArtifactReferences(
    threadId: string,
    messageId: string,
    organizationId: string,
    telemetry?: AgentArtifactReferenceTelemetryContext,
    reach: {
      /** The brands whose messages the reader sees, undefined for all. */
      historyBrandIds?: string[];
      /** The brands whose records the reader sees now, undefined for all. */
      contentLimit?: BrandLimit;
    } = {},
  ): Promise<ResolvedAgentArtifactReference[]> {
    const message = await this.delegate.findFirst({
      select: { brandId: true, id: true },
      where: scopedWhere(organizationId, {
        ...buildAgentMessageBrandWhere(reach.historyBrandIds),
        id: messageId,
        threadId,
      }),
    });
    if (!message) {
      throw new NotFoundException({ message: 'Agent message not found' });
    }
    // Somebody without a brand sees no content, whatever the message links to.
    if (reach.contentLimit?.brandIds.length === 0) {
      return [];
    }

    return this.agentArtifactReferenceService.resolveMessageReferences({
      ...(reach.contentLimit ? { contentLimit: reach.contentLimit } : {}),
      messageId,
      readContext: {
        ...(message.brandId ? { brandId: message.brandId } : {}),
        organizationId,
      },
      telemetry,
    });
  }

  /**
   * Messages for a thread, newest-first, bounded array (no pagination
   * metadata). Used by internal callers (task planning, orchestrator,
   * runtime controller) that only ever page by `page`/`limit` and consume a
   * plain array. Kept return-shape stable for those callers; use
   * `getMessagesPage` for a UI-facing paginated read.
   */
  async getMessagesByRoom(
    roomId: string,
    organizationId: string,
    options: AgentMessagePageOptions = {},
  ): Promise<AgentMessageDocument[]> {
    const { rows } = await this.queryMessagesByRoom(
      roomId,
      organizationId,
      options,
      false,
    );
    return rows;
  }

  /**
   * Keyset-paginated window over a thread's messages, newest-first, walking
   * backward (older) as the cursor advances. Stable under concurrent
   * inserts: the composite `(createdAt, id)` cursor (see
   * `agent-message-cursor.util.ts`) never drops or duplicates rows that
   * share a `createdAt` millisecond, unlike a `createdAt`-only comparison.
   *
   * Fetches `limit + 1` rows to detect `hasMore` without a separate COUNT
   * query, then slices back to `limit`.
   */
  async getMessagesPage(
    roomId: string,
    organizationId: string,
    options: AgentMessagePageOptions = {},
  ): Promise<AgentMessagePage> {
    const { rows, limit } = await this.queryMessagesByRoom(
      roomId,
      organizationId,
      options,
      true,
    );

    const hasMore = rows.length > limit;
    const docs = hasMore ? rows.slice(0, limit) : rows;
    const boundary = docs[docs.length - 1];
    const nextCursor =
      hasMore && boundary
        ? encodeAgentMessageCursor({
            createdAt: boundary.createdAt.toISOString(),
            id: boundary.id,
          })
        : null;

    return { docs, hasMore, nextCursor };
  }

  /**
   * Shared keyset/offset query behind `getMessagesByRoom` and
   * `getMessagesPage`. When `fetchExtra` is true, requests one row past
   * `limit` so the caller can detect `hasMore` without a COUNT query.
   */
  private async queryMessagesByRoom(
    roomId: string,
    organizationId: string,
    options: AgentMessagePageOptions,
    fetchExtra: boolean,
  ): Promise<{ rows: AgentMessageDocument[]; limit: number }> {
    const limit = this.normalizeLimit(
      options.limit,
      DEFAULT_AGENT_MESSAGE_LIMIT,
      MAX_AGENT_MESSAGE_LIMIT,
    );
    const cursorPosition = decodeAgentMessageCursor(options.cursor);
    const page = Math.max(1, options.page ?? 1);
    const skip = cursorPosition ? undefined : (page - 1) * limit;

    const rows = (await this.delegate.findMany({
      where: scopedWhere(organizationId, {
        ...buildAgentMessageCursorWhere(cursorPosition),
        ...buildAgentMessageBrandWhere(options.brandIds),
        threadId: roomId,
      }),
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      skip,
      take: fetchExtra ? limit + 1 : limit,
    })) as AgentMessageDocument[];

    return { limit, rows };
  }

  async getRecentMessages(
    roomId: string,
    limit = 20,
    organizationId?: string,
    brandIds?: string[],
  ): Promise<AgentMessageDocument[]> {
    const safeLimit = this.normalizeLimit(limit, 20, MAX_AGENT_MESSAGE_LIMIT);
    // Prefer org-scoped reads so Postgres can use the composite
    // (organizationId, threadId, isDeleted, createdAt, id) cursor index
    // instead of a threadId-only filter that may sequential-scan.
    const messages = await this.delegate.findMany({
      where: organizationId
        ? scopedWhere(organizationId, {
            ...buildAgentMessageBrandWhere(brandIds),
            threadId: roomId,
          })
        : {
            ...buildAgentMessageBrandWhere(brandIds),
            isDeleted: false,
            threadId: roomId,
          },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      // Chat context only needs content + role + ids — skip oversized JSON
      // payloads (toolCalls / artifactReferences) on the hot LLM window path.
      select: {
        brandId: true,
        content: true,
        createdAt: true,
        id: true,
        metadata: true,
        organizationId: true,
        role: true,
        threadId: true,
        userId: true,
      },
      take: safeLimit,
    });

    // Reverse to chronological order for LLM context
    return (messages as AgentMessageDocument[]).reverse();
  }

  /**
   * Get the latest N messages after a compaction boundary for the sliding window.
   * Uses createdAt as a cursor boundary.
   * Returns messages in chronological order (oldest first).
   * TODO: For strictly monotonic cursor behavior, consider using a sequence field.
   */
  async getMessagesAfter(
    roomId: string,
    afterMessageId: string,
    limit = 5,
  ): Promise<AgentMessageDocument[]> {
    const safeLimit = this.normalizeLimit(limit, 5, MAX_AGENT_MESSAGE_LIMIT);
    // Sort descending to get the LATEST N, then reverse to chronological
    const messages = await this.delegate.findMany({
      where: {
        id: { gt: afterMessageId },
        isDeleted: false,
        threadId: roomId,
      },
      orderBy: { id: 'desc' },
      take: safeLimit,
    });

    return (messages as AgentMessageDocument[]).reverse();
  }

  /**
   * Count all non-deleted messages in a thread. `excludeMessageId` leaves one
   * message out, e.g. the user turn the caller is already acting on.
   */
  async countMessages(
    roomId: string,
    options: { excludeMessageId?: string } = {},
  ): Promise<number> {
    return this.delegate.count({
      where: {
        isDeleted: false,
        threadId: roomId,
        ...(options.excludeMessageId
          ? { id: { not: options.excludeMessageId } }
          : {}),
      },
    });
  }

  /**
   * Count messages after a compaction boundary.
   */
  async countMessagesAfter(
    roomId: string,
    afterMessageId: string,
  ): Promise<number> {
    return this.delegate.count({
      where: {
        id: { gt: afterMessageId },
        isDeleted: false,
        threadId: roomId,
      },
    });
  }

  /**
   * Get a bounded page of non-deleted messages in a thread, in chronological
   * order. Used by compaction; callers must pass a cursor or repeat if they
   * need to process more than DEFAULT_AGENT_MESSAGE_BACKLOG_LIMIT messages.
   */
  async getAllMessages(
    roomId: string,
    options: Pick<AgentMessagePageOptions, 'limit'> = {},
  ): Promise<AgentMessageDocument[]> {
    const limit = this.normalizeLimit(
      options.limit,
      DEFAULT_AGENT_MESSAGE_BACKLOG_LIMIT,
      DEFAULT_AGENT_MESSAGE_BACKLOG_LIMIT,
    );

    return this.delegate.findMany({
      where: {
        isDeleted: false,
        threadId: roomId,
      },
      orderBy: { id: 'asc' },
      take: limit,
    }) as Promise<AgentMessageDocument[]>;
  }

  /**
   * Get a bounded page of non-deleted messages after a boundary, in
   * chronological order.
   */
  async getAllMessagesAfter(
    roomId: string,
    afterMessageId: string,
    options: Pick<AgentMessagePageOptions, 'limit'> = {},
  ): Promise<AgentMessageDocument[]> {
    const limit = this.normalizeLimit(
      options.limit,
      DEFAULT_AGENT_MESSAGE_BACKLOG_LIMIT,
      DEFAULT_AGENT_MESSAGE_BACKLOG_LIMIT,
    );

    return this.delegate.findMany({
      where: {
        id: { gt: afterMessageId },
        isDeleted: false,
        threadId: roomId,
      },
      orderBy: { id: 'asc' },
      take: limit,
    }) as Promise<AgentMessageDocument[]>;
  }

  async findBranchCutoff(
    threadId: string,
    organizationId: string,
    turnId: string,
  ): Promise<BranchCutoff> {
    const reply = await this.delegate.findFirst({
      where: scopedWhere(organizationId, {
        threadId,
        role: 'assistant',
        metadata: { path: ['externalRuntime', 'turnId'], equals: turnId },
      }),
      select: { createdAt: true, id: true },
    });
    if (!reply)
      throw new NotFoundException({
        message: 'Completed source turn not found.',
      });
    return reply;
  }

  async copyMessages(
    sourceRoomId: string,
    targetRoomId: string,
    organizationId: string,
    cutoff?: BranchCutoff,
  ): Promise<void> {
    let cursor: { id: string } | undefined;

    while (true) {
      const docs = await this.delegate.findMany({
        ...(cursor ? { cursor, skip: 1 } : {}),
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        take: DEFAULT_AGENT_MESSAGE_BACKLOG_LIMIT,
        where: scopedWhere(organizationId, {
          threadId: sourceRoomId,
          ...(cutoff
            ? {
                OR: [
                  { createdAt: { lt: cutoff.createdAt } },
                  { createdAt: cutoff.createdAt, id: { lte: cutoff.id } },
                ],
              }
            : {}),
        }),
      });

      if (docs.length === 0) {
        return;
      }

      const links = await Promise.all(
        docs.map((doc) => this.findWorkingLinks(doc)),
      );
      // One insert keeps the ids in the order of the messages.
      await this.prisma.agentMessage.createMany({
        data: docs.map((doc, index) => ({
          ...links[index],
          brandId: doc.brandId,
          content: doc.content,
          createdAt: doc.createdAt,
          isDeleted: doc.isDeleted,
          isLegacyArtifactReferenceEligible: false,
          metadata: doc.metadata ?? undefined,
          organizationId: doc.organizationId,
          role: doc.role,
          threadId: targetRoomId,
          toolCalls: doc.toolCalls ?? undefined,
          userId: doc.userId,
        })) as Prisma.AgentMessageCreateManyInput[],
      });

      if (docs.length < DEFAULT_AGENT_MESSAGE_BACKLOG_LIMIT) {
        return;
      }

      cursor = { id: docs[docs.length - 1].id };
    }
  }

  /**
   * What a stored message links to and still can. A record that was deleted or
   * whose render failed is left out, so it does not stop the copy.
   */
  private async findWorkingLinks(
    doc: AgentMessageDocument,
  ): Promise<AuthorizedAgentArtifactWrite> {
    const persisted = doc as AgentMessageDocument & {
      artifactReferences?: Prisma.JsonValue;
      artifactVersionPinIds?: string[];
    };
    const readContext = {
      ...(doc.brandId ? { brandId: doc.brandId } : {}),
      organizationId: doc.organizationId,
    };
    const { artifactReferences: references } = persisted;
    const inputs = [
      ...(Array.isArray(references) ? references : []).map((reference) => ({
        artifactReferences: [reference],
      })),
      ...(persisted.artifactVersionPinIds ?? []).map((pinId) => ({
        artifactVersionPinIds: [pinId],
      })),
    ];
    const [found, metadataReferences] = await Promise.all([
      Promise.all(
        inputs.map((input) =>
          authorizeAgentArtifactWrite({
            authorizer: this.agentArtifactReferenceService,
            inputs: [input],
            readContext,
          }).catch((error: unknown) => {
            if (error instanceof HttpException) return undefined;
            throw error;
          }),
        ),
      ),
      this.agentArtifactReferenceService.resolveReferencesFromMetadata(
        doc.metadata,
        readContext,
      ),
    ]);
    const working = found.filter((link) => link !== undefined);
    return {
      artifactReferences: dedupeArtifactReferences([
        ...working.flatMap((link) => link.artifactReferences),
        ...metadataReferences,
      ]),
      artifactVersionPinIds: working.flatMap(
        (link) => link.artifactVersionPinIds,
      ),
    };
  }

  private normalizeLimit(
    value: number | undefined,
    defaultLimit: number,
    maxLimit: number,
  ): number {
    if (!Number.isFinite(value) || value == null || value <= 0) {
      return defaultLimit;
    }

    return Math.min(Math.floor(value), maxLimit);
  }
}
