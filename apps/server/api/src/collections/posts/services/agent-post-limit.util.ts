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
import { ConflictException } from '@nestjs/common';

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

interface AgentPostRoom {
  /** Content groups made this week: one post on several channels is one. */
  groups: ReadonlySet<string>;
  perDay: number;
  perWeek: number;
  remainingThisWeek: number;
  remainingToday: number;
}

interface AgentPostAdmissionOptions {
  /** Set by callers with their own timing: only the weekly limit applies. */
  skipsDailyPace?: boolean;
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
      select: { createdAt: true, groupId: true, id: true },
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
    const groups = new Set(rows.map((row) => row.groupId || row.id));
    const earlier = new Set(
      rows
        .filter((row) => row.createdAt < today)
        .map((row) => row.groupId || row.id),
    );
    const isOverRead = rows.length >= MAX_COUNTED_ROWS;
    const remainingThisWeek = isOverRead
      ? 0
      : Math.max(0, limits.perWeek - groups.size);
    return {
      ...limits,
      groups,
      remainingThisWeek,
      remainingToday: Math.min(
        remainingThisWeek,
        Math.max(0, limits.perDay - (groups.size - earlier.size)),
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
    scope: AgentPostScope & { workflowExecutionId?: string },
    count = 1,
  ): Promise<void> => {
    const room = await readAgentPostRoom(client, scope);
    if (!room || room.remainingToday >= count) return;
    const waiting = await findWorkingDraft(client, scope);
    throw new ConflictException(
      waiting
        ? `${describeLimit(room, count)} The text this run wrote is not handed over yet. Call create_post with it:\n${waiting.description}`
        : describeLimit(room, count),
    );
  },
);

/**
 * The text a run wrote and did not hand over yet: the one with this caption,
 * else the oldest.
 */
const findWorkingDraft = traced(
  'findWorkingDraft',
  async (
    client: AgentPostClient,
    scope: AgentPostScope & { workflowExecutionId?: string },
    caption?: string,
  ): Promise<{ description: string; id: string } | undefined> => {
    if (!scope.workflowExecutionId) return undefined;
    const drafts = await client.post.findMany({
      orderBy: { createdAt: 'asc' },
      select: { description: true, id: true },
      take: 100,
      where: scopedWhere(scope.organizationId, {
        agentStrategyId: scope.strategyId,
        groupId: null,
        parentId: null,
        source: AGENT_WORKING_DRAFT_SOURCE,
        workflowExecutionId: scope.workflowExecutionId,
      }),
    });
    return drafts.find((draft) => draft.description === caption) ?? drafts[0];
  },
);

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
    { skipsDailyPace = false }: AgentPostAdmissionOptions = {},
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
    if (candidate.source === AGENT_POST_SOURCE) {
      const draft = await findWorkingDraft(
        tx,
        scope,
        readText(candidate.description),
      );
      if (draft)
        await tx.post.updateMany({
          data: { isDeleted: true },
          where: scopedWhere(organizationId, {
            OR: [{ id: draft.id }, { parentId: draft.id }],
          }),
        });
    }
    const room = await readAgentPostRoom(tx, scope);
    if (!room) return;
    const groupId = readText(candidate.groupId);
    if (groupId && room.groups.has(groupId)) return;
    const remaining = skipsDailyPace
      ? room.remainingThisWeek
      : room.remainingToday;
    if (remaining < 1) throw new ConflictException(describeLimit(room, 1));
  },
);
