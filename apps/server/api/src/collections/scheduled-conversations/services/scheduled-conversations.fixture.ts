import type { ScheduledConversationDocument } from '@api/collections/scheduled-conversations/schemas/scheduled-conversation.schema';
import { Prisma } from '@genfeedai/prisma';
import { vi } from 'vitest';

type Row = ScheduledConversationDocument;
type Where = Record<string, unknown>;

function matches(row: Record<string, unknown>, where: Where = {}): boolean {
  return Object.entries(where).every(([key, expected]) => {
    if (
      expected &&
      typeof expected === 'object' &&
      'in' in (expected as Record<string, unknown>)
    ) {
      return ((expected as { in: unknown[] }).in ?? []).includes(row[key]);
    }
    // Rows without the column are live, as the database default makes them.
    const actual = key === 'isDeleted' ? (row[key] ?? false) : row[key];
    return actual === expected;
  });
}

function applyData(row: Row, data: Record<string, unknown>): Row {
  const next = { ...row } as Record<string, unknown>;
  for (const [key, value] of Object.entries(data)) {
    next[key] = value === Prisma.DbNull ? null : value;
  }
  next.updatedAt = new Date();
  return next as Row;
}

/**
 * An in-memory stand-in for the three tables the scheduled conversation
 * services touch, so specs assert on what is stored rather than on calls.
 */
export function createScheduledConversationStore() {
  const rows = new Map<string, Row>();
  const threads = new Map<
    string,
    {
      id: string;
      isDeleted: boolean;
      organizationId: string;
      status: string;
      title: string;
      userId: string;
    }
  >();
  const executions = new Map<
    string,
    { id: string; organizationId: string; status: string }
  >();
  let sequence = 0;

  const prisma = {
    agentThread: {
      findFirst: vi.fn(async ({ where }: { where: Where }) => {
        const thread = [...threads.values()].find((candidate) =>
          matches(candidate, where),
        );
        return thread ? { status: thread.status } : null;
      }),
      updateMany: vi.fn(
        async ({ data, where }: { data: { title: string }; where: Where }) => {
          let count = 0;
          for (const thread of threads.values()) {
            if (matches(thread, where)) {
              thread.title = data.title;
              count += 1;
            }
          }
          return { count };
        },
      ),
    },
    scheduledConversation: {
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        sequence += 1;
        const now = new Date();
        const row = applyData(
          {
            agentType: 'general',
            createdAt: now,
            id: `csched${String(sequence).padStart(8, '0')}`,
            isDeleted: false,
            isEnabled: true,
            lastError: null,
            lastExecutionId: null,
            lastRunAt: null,
            scheduleInitiatingActor: null,
            threadId: null,
            timezone: 'UTC',
            updatedAt: now,
          } as unknown as Row,
          data,
        );
        rows.set(row.id, row);
        return row;
      }),
      findFirst: vi.fn(
        async ({ where }: { where: Where }) =>
          [...rows.values()].find((row) => matches(row, where)) ?? null,
      ),
      findMany: vi.fn(async ({ where }: { where: Where }) =>
        [...rows.values()].filter((row) => matches(row, where)),
      ),
      update: vi.fn(
        async ({
          data,
          where,
        }: {
          data: Record<string, unknown>;
          where: Where;
        }) => {
          const row = [...rows.values()].find((candidate) =>
            matches(candidate, where),
          );
          if (!row) throw new Error('Record to update not found.');
          const next = applyData(row, data);
          rows.set(next.id, next);
          return next;
        },
      ),
    },
    workflowExecution: {
      findMany: vi.fn(async ({ where }: { where: Where }) =>
        [...executions.values()].filter((execution) =>
          matches(execution, where),
        ),
      ),
    },
  };

  const schedulers = new Map<
    string,
    { cronExpression: string; timezone: string }
  >();
  const queue = {
    removeScheduledConversationScheduler: vi.fn(async (id: string) => {
      schedulers.delete(id);
    }),
    upsertScheduledConversationScheduler: vi.fn(
      async (input: {
        cronExpression: string;
        scheduledConversationId: string;
        timezone: string;
      }) => {
        schedulers.set(input.scheduledConversationId, {
          cronExpression: input.cronExpression,
          timezone: input.timezone,
        });
      },
    ),
  };

  return { executions, prisma, queue, rows, schedulers, threads };
}

export function createLogger() {
  return { debug: vi.fn(), error: vi.fn(), log: vi.fn(), warn: vi.fn() };
}
