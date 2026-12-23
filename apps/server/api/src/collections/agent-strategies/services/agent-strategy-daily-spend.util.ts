import { lockAgentStrategy } from '@api/collections/agent-strategies/services/agent-strategy-config-lock.util';
import { scopedWhere } from '@api/tenancy/scoped-where';
import { CreditReservationStatus } from '@genfeedai/contracts';
import {
  Prisma,
  toPrismaJson,
  WorkflowExecutionStatus,
} from '@genfeedai/prisma';
import { traced } from '@libs/tracing/traced';
import { DateTime } from 'luxon';

/**
 * Metadata key naming the strategy whose daily limit a run's spend counts
 * toward, for runs another strategy run started. Strategy turns themselves
 * carry `strategyId`.
 */
export const SPEND_STRATEGY_METADATA_KEY = 'spendStrategyId';

const DAILY_CREDIT_LIMIT_REASON =
  "The agent's daily credit limit is used up or held by runs still in progress. It resumes the next day.";

/** A run refused because nothing is left of the strategy's daily limit. */
export class AgentDailyCreditLimitError extends Error {
  constructor(readonly strategyId: string) {
    super(DAILY_CREDIT_LIMIT_REASON);
    this.name = 'AgentDailyCreditLimitError';
  }
}

export interface StrategyDailySpendQuery {
  organizationId: string;
  strategyId: string;
  timezone?: string;
  now?: Date;
  /** The run asking: its own unspent budget is not held against it. */
  excludeRunId?: string;
}

export interface StrategyDailySpend {
  /** Settled ledger spend inside today's window. */
  spentCredits: number;
  /**
   * What is no longer free today: settled spend, open holds and the unspent
   * budgets of runs still in progress.
   */
  committedCredits: number;
  dayStart: Date;
  dayEnd: Date;
}

/**
 * Whether a run started now would be given anything: `held` means the limit is
 * reached only by what runs in progress may still spend, so credits can come
 * free; `used_up` means settled spend alone reaches it.
 */
export type StrategyCreditState = 'free' | 'held' | 'used_up';

export interface StrategySpendAdmissionRequest<T> {
  organizationId: string;
  strategyId: string;
  /** The budget the run would carry if the day left room for it. */
  requestedCredits?: number;
  /** Starts the run; the budget it receives is what it must be held to. */
  start: (creditBudget: number | undefined) => Promise<T>;
}

type SpendClient = Pick<
  Prisma.TransactionClient,
  'creditReservation' | 'creditTransaction' | 'workflowExecution'
>;

function record(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

/** Today, from midnight to midnight in the strategy's timezone. */
function resolveStrategyDayWindow(
  timezone: string | undefined,
  now: Date = new Date(),
): { dayStart: Date; dayEnd: Date } {
  const zoned = DateTime.fromJSDate(now, { zone: timezone || 'UTC' });
  const local = zoned.isValid
    ? zoned
    : DateTime.fromJSDate(now, { zone: 'UTC' });
  const start = local.startOf('day');
  return {
    dayStart: start.toJSDate(),
    dayEnd: start.plus({ days: 1 }).toJSDate(),
  };
}

/**
 * The agent's daily cap: its own budget, held to the organization's per-agent
 * cap. Null when neither is set.
 */
export function resolveStrategyDailyLimit(
  dailyCreditBudget: unknown,
  organizationAgentDailyCap: unknown,
): number | null {
  const limits = [
    typeof dailyCreditBudget === 'number' && dailyCreditBudget > 0
      ? dailyCreditBudget
      : null,
    typeof organizationAgentDailyCap === 'number'
      ? organizationAgentDailyCap
      : null,
  ].filter((limit): limit is number => limit !== null);
  return limits.length > 0 ? Math.min(...limits) : null;
}

/** The strategy a run's spend counts toward, if any. */
export function readRunSpendStrategyId(run: {
  strategyId?: string | null;
  result?: unknown;
}): string | null {
  if (run.strategyId) return run.strategyId;
  const inherited = record(record(run.result).metadata)[
    SPEND_STRATEGY_METADATA_KEY
  ];
  return typeof inherited === 'string' && inherited ? inherited : null;
}

function runsOfStrategy(
  strategyId: string,
): Prisma.WorkflowExecutionWhereInput[] {
  return [
    { strategyId },
    {
      result: {
        path: ['metadata', SPEND_STRATEGY_METADATA_KEY],
        equals: strategyId,
      },
    },
  ];
}

/** Breakout responses are charged to a strategy by attribution, not by run. */
function attributedTo(strategyId: string) {
  return {
    path: ['strategyBudgetAttribution', 'strategyId'],
    equals: strategyId,
  };
}

type LedgerRow = {
  id: string;
  amount: number;
  category: string | null;
  workflowExecutionId: string | null;
};

const LEDGER_SELECT = {
  id: true,
  amount: true,
  category: true,
  workflowExecutionId: true,
} as const;

const HOLD_SELECT = {
  id: true,
  amount: true,
  settledAmount: true,
  workflowExecutionId: true,
} as const;

function signed(row: LedgerRow): Prisma.Decimal {
  const amount = new Prisma.Decimal(row.amount).abs();
  return row.category === 'refund' ? amount.negated() : amount;
}

function sum(values: Prisma.Decimal[]): Prisma.Decimal {
  return values.reduce(
    (total, value) => total.plus(value),
    new Prisma.Decimal(0),
  );
}

/**
 * The strategy's spend for today, read from the credit ledger. Nothing is
 * counted up as runs finish, so a charge counts once however often its run is
 * finished, and whatever the run's outcome.
 */
export const readStrategyDailySpend = traced(
  'readStrategyDailySpend',
  async (
    client: SpendClient,
    query: Readonly<StrategyDailySpendQuery>,
  ): Promise<StrategyDailySpend> => {
    const { organizationId, strategyId } = query;
    const { dayStart, dayEnd } = resolveStrategyDayWindow(
      query.timezone,
      query.now,
    );
    const ledgerWhere = scopedWhere(organizationId, {
      category: { in: ['deduct', 'refund'] },
    });
    const todayWhere = {
      ...ledgerWhere,
      createdAt: { gte: dayStart, lt: dayEnd },
    };
    const holdWhere = scopedWhere(organizationId, {
      status: CreditReservationStatus.RESERVED,
    });

    // One at a time: the client may be a transaction, which has one connection.
    const runRows = await client.creditTransaction.findMany({
      where: { ...todayWhere, workflowExecutionId: { not: null } },
      select: LEDGER_SELECT,
    });
    const attributedRows = await client.creditTransaction.findMany({
      where: { ...todayWhere, metadata: attributedTo(strategyId) },
      select: LEDGER_SELECT,
    });
    const runHolds = await client.creditReservation.findMany({
      where: { ...holdWhere, workflowExecutionId: { not: null } },
      select: HOLD_SELECT,
    });
    const attributedHolds = await client.creditReservation.findMany({
      where: { ...holdWhere, metadata: attributedTo(strategyId) },
      select: HOLD_SELECT,
    });
    const activeRuns = await client.workflowExecution.findMany({
      where: scopedWhere(organizationId, {
        status: {
          in: [
            WorkflowExecutionStatus.PENDING,
            WorkflowExecutionStatus.RUNNING,
          ],
        },
        OR: runsOfStrategy(strategyId),
      }),
      select: { id: true, result: true },
    });

    const chargedRunIds = [
      ...new Set(
        [...runRows, ...runHolds]
          .map((row) => row.workflowExecutionId)
          .filter((id): id is string => Boolean(id)),
      ),
    ];
    // Deleting a run from history does not give its credits back.
    const ownRuns = chargedRunIds.length
      ? await client.workflowExecution.findMany({
          where: {
            AND: [{ OR: runsOfStrategy(strategyId) }],
            OR: [
              scopedWhere(organizationId, {
                id: { in: chargedRunIds },
                isDeleted: false,
              }),
              scopedWhere(organizationId, {
                id: { in: chargedRunIds },
                isDeleted: true,
              }),
            ],
          },
          select: { id: true },
        })
      : [];
    const ownRunIds = new Set(ownRuns.map((run) => run.id));
    const isOwnRun = (row: { workflowExecutionId: string | null }) =>
      row.workflowExecutionId !== null &&
      ownRunIds.has(row.workflowExecutionId);

    const rows = new Map(
      [...runRows.filter(isOwnRun), ...attributedRows].map((row) => [
        row.id,
        row,
      ]),
    );
    const holds = new Map(
      [...runHolds.filter(isOwnRun), ...attributedHolds].map((hold) => [
        hold.id,
        hold,
      ]),
    );
    const held = (hold: { amount: number; settledAmount: number | null }) =>
      new Prisma.Decimal(hold.amount).minus(hold.settledAmount ?? 0);
    const spent = Prisma.Decimal.max(sum([...rows.values()].map(signed)), 0);

    const claims = activeRuns.flatMap((run) => {
      const request = record(record(record(run.result).inputValues).request);
      return run.id !== query.excludeRunId &&
        typeof request.creditBudget === 'number'
        ? [{ id: run.id, budget: request.creditBudget }]
        : [];
    });
    // A run may have charged before midnight: all of it comes off its budget.
    const claimedRows = claims.length
      ? await client.creditTransaction.findMany({
          where: {
            ...ledgerWhere,
            workflowExecutionId: { in: claims.map((claim) => claim.id) },
          },
          select: LEDGER_SELECT,
        })
      : [];
    const unspent = claims.map((claim) => {
      const used = sum([
        ...claimedRows
          .filter((row) => row.workflowExecutionId === claim.id)
          .map(signed),
        ...[...holds.values()]
          .filter((hold) => hold.workflowExecutionId === claim.id)
          .map(held),
      ]);
      return Prisma.Decimal.max(
        new Prisma.Decimal(claim.budget).minus(used),
        0,
      );
    });

    return {
      spentCredits: spent.toNumber(),
      committedCredits: spent
        .plus(sum([...holds.values()].map(held)))
        .plus(sum(unspent))
        .toNumber(),
      dayStart,
      dayEnd,
    };
  },
);

/**
 * Rewrites the totals the strategy shows from the ledger. They are only a copy
 * for display and reporting: limits are checked against the ledger itself.
 * Safe to repeat, and concurrent callers queue on the strategy lock.
 */
export const syncStrategyDailySpend = traced(
  'syncStrategyDailySpend',
  async (
    transaction: Prisma.TransactionClient,
    input: { organizationId: string; strategyId: string; now?: Date },
  ): Promise<StrategyDailySpend | null> => {
    const { organizationId, strategyId } = input;
    await lockAgentStrategy(transaction, strategyId);
    const strategy = await transaction.agentStrategy.findFirst({
      where: scopedWhere(organizationId, { id: strategyId }),
      select: { config: true },
    });
    if (!strategy) return null;
    const config = record(strategy.config);
    const spend = await readStrategyDailySpend(transaction, {
      organizationId,
      strategyId,
      now: input.now,
      ...(typeof config.timezone === 'string'
        ? { timezone: config.timezone }
        : {}),
    });
    await transaction.agentStrategy.update({
      where: scopedWhere(organizationId, { id: strategyId }),
      data: {
        config: toPrismaJson({
          ...config,
          creditsUsedToday: spend.spentCredits,
          dailyCreditsUsed: spend.spentCredits,
        }),
      },
    });
    return spend;
  },
);
