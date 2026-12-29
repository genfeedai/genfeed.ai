import { readArtifactRecord } from '@api/agent-artifacts/agent-artifact-material.util';
import {
  getCadenceDayStart,
  getCadenceWeek,
  resolveAgentPostLimits,
} from '@api/collections/agent-strategies/services/agent-strategy-cadence.util';
import { lockAgentStrategy } from '@api/collections/agent-strategies/services/agent-strategy-config-lock.util';
import { scopedWhere } from '@api/tenancy/scoped-where';
import { PersistedReviewDecision } from '@genfeedai/contracts';
import type { Prisma } from '@genfeedai/prisma';
import { traced } from '@libs/tracing/traced';
import { BadRequestException, ConflictException } from '@nestjs/common';

/** `source` of a post an agent wrote with `create_post`. */
const AGENT_POST_SOURCE = 'agent';

/**
 * `source` of the text `generate_content` saves during an agent's run. The run
 * hands it over with `create_post`, which replaces this draft.
 */
export const AGENT_WORKING_DRAFT_SOURCE = 'agent-working-draft';

/** Enough rows for 100 posts a week on every channel, refused ones left out. */
const MAX_COUNTED_ROWS = 2001;

type AgentPostClient = Pick<Prisma.TransactionClient, 'agentStrategy' | 'post'>;

interface AgentPostScope {
  organizationId: string;
  strategyId: string;
}

interface AgentRunScope extends AgentPostScope {
  workflowExecutionId?: string;
}

interface WorkingDraft {
  description: string;
  id: string;
}

/** What tells whether a post is a new piece of content or part of another. */
interface AgentPiece {
  groupId?: string | null;
  id: string;
  language?: string | null;
  originalPostId?: string | null;
}

interface AgentPostRoom {
  /** The posts of the week, oldest first. */
  made: readonly AgentPiece[];
  perDay: number;
  perWeek: number;
  remainingThisWeek: number;
  remainingToday: number;
}

interface AgentPostAdmissionOptions {
  /** The run's generated text this post takes the place of. */
  replacesDraftId?: string;
  /** Set by callers with their own timing: only the weekly limit applies. */
  skipsDailyPace?: boolean;
}

/**
 * The pieces of content behind these posts, oldest first. One post on several
 * channels is one piece, and so are a post and its translations. A second
 * translation into the same language is a piece of its own.
 */
function countPieces(posts: readonly AgentPiece[]): Set<string> {
  const pieceOf = new Map<string, string>();
  const translated = new Set<string>();
  for (const { groupId, id, language, originalPostId } of posts) {
    const translation = `${originalPostId}:${language}`;
    const isTranslation =
      originalPostId && language && !translated.has(translation);
    if (isTranslation) translated.add(translation);
    pieceOf.set(
      id,
      isTranslation
        ? (pieceOf.get(originalPostId) ?? originalPostId)
        : groupId || id,
    );
  }
  return new Set(pieceOf.values());
}

function countNewPieces(
  { made }: AgentPostRoom,
  planned: readonly AgentPiece[],
): number {
  return countPieces([...made, ...planned]).size - countPieces(made).size;
}

/**
 * What the agent may still make. A post counts in the week it was created,
 * whether it waits in Approvals, is scheduled or is live. A refused or deleted
 * one frees its place. Null when the agent has no weekly number, or plans its
 * own cadence with a separate publishing ceiling.
 */
export const readAgentPostRoom = traced(
  'readAgentPostRoom',
  async (
    client: AgentPostClient,
    { organizationId, strategyId }: AgentPostScope,
    now = new Date(),
  ): Promise<AgentPostRoom | null> => {
    const strategy = await client.agentStrategy.findFirst({
      select: { config: true },
      where: scopedWhere(organizationId, { id: strategyId }),
    });
    const config = readArtifactRecord(strategy?.config);
    const limits = resolveAgentPostLimits(config);
    if (!limits) return null;
    const timezone =
      typeof config.timezone === 'string' ? config.timezone : 'UTC';
    const { start, end } = getCadenceWeek(timezone, now);
    const today = getCadenceDayStart(timezone, now);
    const rows = await client.post.findMany({
      orderBy: { createdAt: 'asc' },
      select: {
        createdAt: true,
        groupId: true,
        id: true,
        language: true,
        originalPostId: true,
      },
      take: MAX_COUNTED_ROWS,
      where: scopedWhere(organizationId, {
        agentStrategyId: strategyId,
        createdAt: { gte: start, lt: end },
        OR: [
          { reviewDecision: null },
          { reviewDecision: { not: PersistedReviewDecision.REJECTED } },
        ],
        parentId: null,
      }),
    });
    const pieces = countPieces(rows).size;
    const earlier = countPieces(rows.filter((row) => row.createdAt < today));
    const isOverRead = rows.length >= MAX_COUNTED_ROWS;
    const remainingThisWeek = isOverRead
      ? 0
      : Math.max(0, limits.perWeek - pieces);
    return {
      ...limits,
      made: rows,
      remainingThisWeek,
      remainingToday: Math.min(
        remainingThisWeek,
        Math.max(0, limits.perDay - (pieces - earlier.size)),
      ),
    };
  },
);

function describeLimit(room: AgentPostRoom, count: number): string {
  if (room.remainingThisWeek < 1)
    return `This agent has made its ${room.perWeek} posts for this week. Refused posts do not count. Make no more posts until next week.`;
  if (room.remainingToday < 1)
    return `This agent has made its ${room.perDay === 1 ? 'post' : `${room.perDay} posts`} for today, at ${room.perWeek} posts a week. Make no more posts in this run.`;
  return `This agent may make ${room.remainingToday} more today, not ${count}, at ${room.perWeek} posts a week.`;
}

/**
 * Refuses paid work whose posts could not be saved. Holds no lock: the write
 * itself is admitted again by `admitAgentPost`.
 */
export const assertAgentPostRoom = traced(
  'assertAgentPostRoom',
  async (
    client: AgentPostClient,
    scope: AgentRunScope,
    planned: number | readonly AgentPiece[] = 1,
  ): Promise<void> => {
    const room = await readAgentPostRoom(client, scope);
    if (!room) return;
    const count =
      typeof planned === 'number' ? planned : countNewPieces(room, planned);
    if (count < 1 || room.remainingToday >= count) return;
    throw new ConflictException(
      describeLimit(room, count) +
        describeWaiting(await readWorkingDrafts(client, scope)),
    );
  },
);

/** The texts a run wrote and did not hand over yet, oldest first. */
const readWorkingDrafts = traced(
  'readWorkingDrafts',
  async (
    client: AgentPostClient,
    { organizationId, strategyId, workflowExecutionId }: AgentRunScope,
  ): Promise<WorkingDraft[]> =>
    workflowExecutionId
      ? client.post.findMany({
          orderBy: { createdAt: 'asc' },
          select: { description: true, id: true },
          take: 100,
          where: scopedWhere(organizationId, {
            agentStrategyId: strategyId,
            groupId: null,
            parentId: null,
            source: AGENT_WORKING_DRAFT_SOURCE,
            workflowExecutionId,
          }),
        })
      : [],
);

function describeWaiting(drafts: readonly WorkingDraft[]): string {
  if (!drafts.length) return '';
  const texts = drafts.map(
    ({ description, id }) => `\ndraftPostId ${id}: ${description}`,
  );
  return ` This run wrote text that is not handed over yet. Call create_post with the text and its draftPostId:${texts.join('')}`;
}

/**
 * The generated text a post takes the place of: the one the call names, else
 * the one with the same words. Any other draft stays, since a person may be
 * working on it.
 */
function findReplacedDraft(
  drafts: readonly WorkingDraft[],
  caption?: string,
  replacesDraftId?: string,
): WorkingDraft | undefined {
  if (!replacesDraftId)
    return drafts.find(({ description }) => description === caption);
  const named = drafts.find(({ id }) => id === replacesDraftId);
  if (!named)
    throw new BadRequestException(
      `draftPostId ${replacesDraftId} is not text this run generated and still has to hand over. Pass the postId generate_content returned, or leave draftPostId out.`,
    );
  return named;
}

function readText(value: unknown): string | undefined {
  return typeof value === 'string' && value ? value : undefined;
}

/** A first post of an agent; replies and first comments belong to it. */
export function isAgentPost(
  candidate: Readonly<Record<string, unknown>>,
): boolean {
  return Boolean(candidate.agentStrategyId) && !candidate.parentId;
}

/**
 * Admits one new post of an agent inside the transaction that writes it. The
 * agent's lock makes parallel and retried runs count one after the other, so
 * none of them can pass the weekly limit.
 */
export const admitAgentPost = traced(
  'admitAgentPost',
  async (
    tx: Prisma.TransactionClient,
    candidate: Readonly<Record<string, unknown>>,
    { replacesDraftId, skipsDailyPace = false }: AgentPostAdmissionOptions = {},
  ): Promise<void> => {
    const strategyId = readText(candidate.agentStrategyId);
    const organizationId = readText(candidate.organizationId);
    if (!isAgentPost(candidate) || !strategyId) return;
    if (!organizationId)
      throw new ConflictException('An agent post requires an organization.');
    const scope = {
      organizationId,
      strategyId,
      workflowExecutionId: readText(candidate.workflowExecutionId),
    };
    await lockAgentStrategy(tx, strategyId);
    const drafts =
      candidate.source === AGENT_POST_SOURCE
        ? await readWorkingDrafts(tx, scope)
        : [];
    const replaced = findReplacedDraft(
      drafts,
      readText(candidate.description),
      replacesDraftId,
    );
    if (replaced)
      await tx.post.updateMany({
        data: { isDeleted: true },
        where: scopedWhere(organizationId, {
          OR: [{ id: replaced.id }, { parentId: replaced.id }],
        }),
      });
    const room = await readAgentPostRoom(tx, scope);
    if (!room) return;
    const isNewPiece = countNewPieces(room, [
      {
        groupId: readText(candidate.groupId),
        id: 'candidate',
        language: readText(candidate.language),
        originalPostId: readText(candidate.originalPostId),
      },
    ]);
    const remaining = skipsDailyPace
      ? room.remainingThisWeek
      : room.remainingToday;
    if (isNewPiece && remaining < 1)
      throw new ConflictException(
        describeLimit(room, 1) +
          describeWaiting(drafts.filter((draft) => draft !== replaced)),
      );
  },
);
