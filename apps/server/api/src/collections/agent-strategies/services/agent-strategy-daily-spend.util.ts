import { lockAgentStrategy } from '@api/collections/agent-strategies/services/agent-strategy-config-lock.util';
import { getNextWeeklyReset } from '@api/collections/workflows/services/agent-autopilot-time.util';
import { scopedWhere } from '@api/tenancy/scoped-where';
import { Prisma, toPrismaJson } from '@genfeedai/prisma';
import { runHandledRawSql } from '@libs/prisma/brand-limit.context';
import { traced } from '@libs/tracing/traced';
import { DateTime } from 'luxon';

/**
 * Metadata key naming the strategy whose limits a run's spend counts toward,
 * for runs another strategy run started. Strategy turns themselves carry
 * `strategyId`.
 */
export const SPEND_STRATEGY_METADATA_KEY = 'spendStrategyId';

/**
 * Metadata key naming the agent turn that started this run: a tool's own run,
 * whose charges come off that turn's budget, or a helper turn, whose budget was
 * set aside from it.
 */
export const SPEND_RUN_METADATA_KEY = 'spendRunId';

/** The workflow whose runs hold themselves to a credit budget. */
export const BUDGETED_WORKFLOW_ID = 'agent.turn.execute';

/**
 * Metadata key holding all a retried run may have charged or set aside for its
 * helpers by its end: what it took before the retry plus the budget the retry
 * was given. The run's original budget stays on its request.
 */
export const RETRY_CREDIT_ALLOWANCE_KEY = 'retryCreditAllowance';

interface StrategyPeriodSpend {
  start: Date;
  end: Date;
  /** Settled ledger spend inside the window. */
  spentCredits: number;
  /**
   * What is no longer free: settled spend, open holds and the unspent budgets
   * of runs still in progress.
   */
  committedCredits: number;
}

export interface StrategySpend {
  /** Midnight to midnight in the strategy's timezone. */
  day: StrategyPeriodSpend;
  /** Monday to Monday, UTC. */
  week: StrategyPeriodSpend;
  /** The UTC calendar month. */
  month: StrategyPeriodSpend;
}

interface SpendingStrategy {
  id: string;
  timezone?: string;
}

interface StrategySpendQuery {
  organizationId: string;
  now?: Date;
  /** The run asking: its own unspent budget is not held against it. */
  excludeRunId?: string;
}

interface StrategyRun {
  runId: string;
  /** The strategy the run's spend counts toward. */
  strategyId: string;
}

interface RunSpend {
  allocated: number;
  charged: number;
}

type SpendClient = Pick<Prisma.TransactionClient, '$queryRaw'>;

type SpendRow = {
  strategyId: string;
  daySpent: number;
  weekSpent: number;
  monthSpent: number;
  reserved: number;
};

type SpendWindow = Pick<StrategyPeriodSpend, 'start' | 'end'>;

function record(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function resolveDayWindow(
  timezone: string | undefined,
  now: Date,
): SpendWindow {
  const zoned = DateTime.fromJSDate(now, { zone: timezone || 'UTC' });
  const local = zoned.isValid
    ? zoned
    : DateTime.fromJSDate(now, { zone: 'UTC' });
  const start = local.startOf('day');
  return { start: start.toJSDate(), end: start.plus({ days: 1 }).toJSDate() };
}

function resolveWeekWindow(now: Date): SpendWindow {
  const end = getNextWeeklyReset(now);
  const start = new Date(end);
  start.setUTCDate(start.getUTCDate() - 7);
  return { start, end };
}

function resolveMonthWindow(now: Date): SpendWindow {
  const [year, month] = [now.getUTCFullYear(), now.getUTCMonth()];
  return {
    start: new Date(Date.UTC(year, month, 1)),
    end: new Date(Date.UTC(year, month + 1, 1)),
  };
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

const SIGNED_AMOUNT = Prisma.sql`(CASE WHEN t."category" = 'refund' THEN -ABS(t."amount") ELSE ABS(t."amount") END)::numeric`;

const LEDGER_ROW = Prisma.sql`t."isDeleted" = false AND t."category" IN ('deduct', 'refund')`;

/** Each expression must match its partial index for Postgres to use it. */
const RUN_SPEND_STRATEGY = Prisma.sql`(e."result" #>> '{metadata,spendStrategyId}'::text[])`;
const ATTRIBUTED_STRATEGY = Prisma.sql`(t."metadata" #>> '{strategyBudgetAttribution,strategyId}'::text[])`;

const SPENT_FOR_RUN = Prisma.sql`(e."result" #>> '{metadata,spendRunId}'::text[])`;
const REQUESTED_BUDGET = Prisma.sql`CASE
  WHEN jsonb_typeof(e."result" #> '{inputValues,request,creditBudget}') = 'number'
    THEN (e."result" #>> '{inputValues,request,creditBudget}')::numeric
END`;

/**
 * The budgets a run gave its helpers, whatever became of them: what a helper
 * leaves unspent does not return to the run.
 */
const helperBudgets = (
  organizationId: string,
  strategyId: Prisma.Sql,
  runId: Prisma.Sql,
) => Prisma.sql`COALESCE((SELECT SUM(${REQUESTED_BUDGET}) FROM "workflow_executions" e
  WHERE e."organizationId" = ${organizationId}
    AND ${RUN_SPEND_STRATEGY} = ${strategyId}
    AND e."canonicalId" = ${BUDGETED_WORKFLOW_ID}
    AND ${SPENT_FOR_RUN} = ${runId}), 0)`;

const RUN_BUDGET = Prisma.sql`CASE
  WHEN jsonb_typeof(e."result" #> '{metadata,retryCreditAllowance}') = 'number'
    THEN (e."result" #>> '{metadata,retryCreditAllowance}')::numeric
  ELSE ${REQUESTED_BUDGET}
END`;

/**
 * One row per strategy. `OFFSET 0` keeps the lookups per strategy and per run:
 * without it Postgres may read the organization's whole month instead.
 */
function buildSpendQuery(
  strategies: readonly { id: string; day: SpendWindow }[],
  windows: { week: SpendWindow; month: SpendWindow },
  { organizationId, excludeRunId }: StrategySpendQuery,
): Prisma.Sql {
  const { week, month } = windows;
  const from = new Date(
    Math.min(
      week.start.getTime(),
      month.start.getTime(),
      ...strategies.map(({ day }) => day.start.getTime()),
    ),
  ).toISOString();
  const within = ({ start, end }: SpendWindow) =>
    Prisma.sql`c."createdAt" >= ${start.toISOString()}::timestamp AND c."createdAt" < ${end.toISOString()}::timestamp`;
  return Prisma.sql`
    WITH strategies AS (
      SELECT * FROM unnest(
        ${strategies.map(({ id }) => id)}::text[],
        ${strategies.map(({ day }) => day.start.toISOString())}::timestamp[],
        ${strategies.map(({ day }) => day.end.toISOString())}::timestamp[]
      ) AS s("strategyId", "dayStart", "dayEnd")
    ),
    -- Deleting a run from history does not give its credits back.
    runs AS MATERIALIZED (
      SELECT s."strategyId", r."id", r."isActive"
      FROM strategies s CROSS JOIN LATERAL (
        SELECT e."id",
          e."status" IN ('PENDING', 'RUNNING') AND NOT e."isDeleted" AS "isActive"
        FROM "workflow_executions" e
        WHERE e."organizationId" = ${organizationId}
          AND e."strategyId" = s."strategyId"
        OFFSET 0
      ) r
      UNION
      SELECT s."strategyId", r."id", r."isActive"
      FROM strategies s CROSS JOIN LATERAL (
        SELECT e."id",
          e."status" IN ('PENDING', 'RUNNING') AND NOT e."isDeleted" AS "isActive"
        FROM "workflow_executions" e
        WHERE e."organizationId" = ${organizationId}
          AND ${RUN_SPEND_STRATEGY} = s."strategyId"
        OFFSET 0
      ) r
    ),
    charges AS (
      SELECT r."strategyId", c."id", c."createdAt", c."credits"
      FROM runs r CROSS JOIN LATERAL (
        SELECT t."id", t."createdAt", ${SIGNED_AMOUNT} AS "credits"
        FROM "credit_transactions" t
        WHERE t."organizationId" = ${organizationId}
          AND t."workflowExecutionId" = r."id"
          AND ${LEDGER_ROW}
          AND t."createdAt" >= ${from}::timestamp
        OFFSET 0
      ) c
      UNION
      SELECT s."strategyId", c."id", c."createdAt", c."credits"
      FROM strategies s CROSS JOIN LATERAL (
        SELECT t."id", t."createdAt", ${SIGNED_AMOUNT} AS "credits"
        FROM "credit_transactions" t
        WHERE t."organizationId" = ${organizationId}
          AND ${ATTRIBUTED_STRATEGY} = s."strategyId"
          AND ${LEDGER_ROW}
          AND t."createdAt" >= ${from}::timestamp
        OFFSET 0
      ) c
    ),
    open_holds AS MATERIALIZED (
      SELECT t."id", t."workflowExecutionId", ${ATTRIBUTED_STRATEGY} AS "attributedTo",
        (t."amount" - COALESCE(t."settledAmount", 0))::numeric AS "credits"
      FROM "credit_reservations" t
      WHERE t."organizationId" = ${organizationId}
        AND t."status" = 'RESERVED' AND t."isDeleted" = false
    ),
    holds AS (
      SELECT r."strategyId", h."id", h."workflowExecutionId", h."credits"
      FROM open_holds h JOIN runs r ON r."id" = h."workflowExecutionId"
      UNION
      SELECT s."strategyId", h."id", h."workflowExecutionId", h."credits"
      FROM open_holds h JOIN strategies s ON s."strategyId" = h."attributedTo"
    ),
    -- A run may have charged before the window: all of it comes off its budget.
    -- So do its helpers' budgets, which are held under the helpers' own runs.
    unspent AS (
      SELECT r."strategyId",
        GREATEST(b."credits"
          - COALESCE((SELECT SUM(${SIGNED_AMOUNT}) FROM "credit_transactions" t
              WHERE t."organizationId" = ${organizationId}
                AND t."workflowExecutionId" = r."id" AND ${LEDGER_ROW}), 0)
          - COALESCE((SELECT SUM(h."credits") FROM holds h
              WHERE h."strategyId" = r."strategyId"
                AND h."workflowExecutionId" = r."id"), 0)
          - ${helperBudgets(organizationId, Prisma.sql`r."strategyId"`, Prisma.sql`r."id"`)},
          0) AS "credits"
      FROM runs r CROSS JOIN LATERAL (
        SELECT ${RUN_BUDGET} AS "credits" FROM "workflow_executions" e
        WHERE e."id" = r."id" AND e."organizationId" = ${organizationId}
      ) b
      WHERE r."isActive" AND b."credits" IS NOT NULL
        AND r."id" IS DISTINCT FROM ${excludeRunId ?? null}::text
    ),
    spent AS (
      SELECT c."strategyId",
        SUM(c."credits") FILTER (WHERE c."createdAt" >= s."dayStart" AND c."createdAt" < s."dayEnd") AS "day",
        SUM(c."credits") FILTER (WHERE ${within(week)}) AS "week",
        SUM(c."credits") FILTER (WHERE ${within(month)}) AS "month"
      FROM charges c JOIN strategies s ON s."strategyId" = c."strategyId"
      GROUP BY c."strategyId"
    )
    SELECT s."strategyId",
      GREATEST(COALESCE(p."day", 0), 0)::float8 AS "daySpent",
      GREATEST(COALESCE(p."week", 0), 0)::float8 AS "weekSpent",
      GREATEST(COALESCE(p."month", 0), 0)::float8 AS "monthSpent",
      (COALESCE((SELECT SUM(h."credits") FROM holds h WHERE h."strategyId" = s."strategyId"), 0)
        + COALESCE((SELECT SUM(u."credits") FROM unspent u WHERE u."strategyId" = s."strategyId"), 0)
      )::float8 AS "reserved"
    FROM strategies s LEFT JOIN spent p ON p."strategyId" = s."strategyId"
  `;
}

/**
 * What each strategy spent, read from the credit ledger: its own runs, runs
 * they started and breakout responses attributed to it. Nothing is counted up
 * as runs finish, so a charge counts once however often its run is finished,
 * and whatever the run's outcome.
 */
export const readStrategiesSpend = traced(
  'readStrategiesSpend',
  async (
    client: SpendClient,
    strategies: readonly SpendingStrategy[],
    query: Readonly<StrategySpendQuery>,
  ): Promise<Map<string, StrategySpend>> => {
    if (strategies.length === 0) return new Map();
    const now = query.now ?? new Date();
    const windows = {
      week: resolveWeekWindow(now),
      month: resolveMonthWindow(now),
    };
    const days = strategies.map(({ id, timezone }) => ({
      id,
      day: resolveDayWindow(timezone, now),
    }));
    // sql-risk-audit: ignore raw-sql-review -- Aggregates one organization's ledger for the named strategies through their partial indexes and returns one row per strategy; every table read is pinned to organizationId.
    const rows = await runHandledRawSql('checked-records', () =>
      client.$queryRaw<SpendRow[]>(buildSpendQuery(days, windows, query)),
    );
    const byStrategy = new Map(rows.map((row) => [row.strategyId, row]));
    return new Map(
      days.map(({ id, day }) => {
        const row = byStrategy.get(id);
        const period = (window: SpendWindow, spent = 0) => ({
          ...window,
          spentCredits: spent,
          committedCredits: new Prisma.Decimal(spent)
            .plus(row?.reserved ?? 0)
            .toNumber(),
        });
        return [
          id,
          {
            day: period(day, row?.daySpent),
            week: period(windows.week, row?.weekSpent),
            month: period(windows.month, row?.monthSpent),
          },
        ];
      }),
    );
  },
);

export const readStrategySpend = traced(
  'readStrategySpend',
  async (
    client: SpendClient,
    strategy: SpendingStrategy,
    query: Readonly<StrategySpendQuery>,
  ): Promise<StrategySpend> => {
    const spend = (await readStrategiesSpend(client, [strategy], query)).get(
      strategy.id,
    );
    if (!spend) throw new Error('Agent strategy spend could not be read');
    return spend;
  },
);

/**
 * What one run took so far. `charged`: the settled charges and open holds of
 * the run and of the tools it ran. `allocated`: the budgets it set aside for
 * its helpers, which charge those themselves.
 */
export const readRunSpend = traced(
  'readRunSpend',
  async (
    client: SpendClient,
    organizationId: string,
    { runId, strategyId }: StrategyRun,
  ): Promise<RunSpend> => {
    // sql-risk-audit: ignore raw-sql-review -- One run's charges, holds and helper budgets in one organization (the spend strategy and workflow_accounting indexes); returns two totals.
    const [row] = await runHandledRawSql('checked-records', () =>
      client.$queryRaw<RunSpend[]>(Prisma.sql`
        WITH runs AS MATERIALIZED (
          SELECT ${runId}::text AS "id"
          UNION
          SELECT e."id" FROM "workflow_executions" e
          WHERE e."organizationId" = ${organizationId}
            AND ${RUN_SPEND_STRATEGY} = ${strategyId}
            AND e."canonicalId" IS DISTINCT FROM ${BUDGETED_WORKFLOW_ID}
            AND e."createdAt" >= (SELECT p."createdAt" FROM "workflow_executions" p
              WHERE p."id" = ${runId} AND p."organizationId" = ${organizationId})
            AND ${SPENT_FOR_RUN} = ${runId}
        )
        SELECT GREATEST(
          COALESCE((SELECT SUM(${SIGNED_AMOUNT}) FROM "credit_transactions" t
            WHERE t."organizationId" = ${organizationId}
              AND t."workflowExecutionId" IN (SELECT "id" FROM runs) AND ${LEDGER_ROW}), 0)
          + COALESCE((SELECT SUM(t."amount" - COALESCE(t."settledAmount", 0))::numeric
            FROM "credit_reservations" t
            WHERE t."organizationId" = ${organizationId}
              AND t."workflowExecutionId" IN (SELECT "id" FROM runs)
              AND t."status" = 'RESERVED' AND t."isDeleted" = false), 0),
          0)::float8 AS "charged",
          ${helperBudgets(
            organizationId,
            Prisma.sql`${strategyId}`,
            Prisma.sql`${runId}`,
          )}::float8 AS "allocated"`),
    );
    if (!row) throw new Error('The spend of a run could not be read');
    return row;
  },
);

/**
 * Rewrites the totals the strategy shows from the ledger. They are only a copy
 * for display: limits are checked against the ledger itself. Safe to repeat,
 * and concurrent callers queue on the strategy lock.
 */
export const syncStrategySpend = traced(
  'syncStrategySpend',
  async (
    transaction: Prisma.TransactionClient,
    input: { organizationId: string; strategyId: string; now?: Date },
  ): Promise<StrategySpend | null> => {
    const { organizationId, strategyId } = input;
    await lockAgentStrategy(transaction, strategyId);
    const strategy = await transaction.agentStrategy.findFirst({
      where: scopedWhere(organizationId, { id: strategyId }),
      select: { config: true },
    });
    if (!strategy) return null;
    const config = record(strategy.config);
    const spend = await readStrategySpend(
      transaction,
      {
        id: strategyId,
        ...(typeof config.timezone === 'string'
          ? { timezone: config.timezone }
          : {}),
      },
      { organizationId, now: input.now },
    );
    await transaction.agentStrategy.update({
      where: scopedWhere(organizationId, { id: strategyId }),
      data: {
        config: toPrismaJson({
          ...config,
          creditsUsedToday: spend.day.spentCredits,
          dailyCreditsUsed: spend.day.spentCredits,
          creditsUsedThisWeek: spend.week.spentCredits,
          monthToDateCreditsUsed: spend.month.spentCredits,
          dailyCreditResetAt: spend.day.end.toISOString(),
          dailyResetAt: spend.day.end.toISOString(),
          weeklyResetAt: spend.week.end.toISOString(),
          monthlyResetAt: spend.month.end.toISOString(),
        }),
      },
    });
    return spend;
  },
);
