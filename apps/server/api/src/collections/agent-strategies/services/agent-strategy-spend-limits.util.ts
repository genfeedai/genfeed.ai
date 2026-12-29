import type { StrategySpend } from '@api/collections/agent-strategies/services/agent-strategy-daily-spend.util';
import {
  resolveAgentSpendLimits,
  resolveMonthlyCreditBudget,
} from '@genfeedai/contracts/constants';

/** `run` is the budget the run itself was started with. */
export type AgentCreditLimitKind =
  | 'daily'
  | 'weekly'
  | 'monthly'
  | 'brand'
  | 'run';

export interface StrategyCreditLimits {
  daily: number | null;
  weekly: number | null;
  monthly: number | null;
}

export interface CreditLimitUsage {
  kind: Exclude<AgentCreditLimitKind, 'run'>;
  limit: number;
  spentCredits: number;
  committedCredits: number;
}

/**
 * Whether a run started now would be given anything: `used_up` means settled
 * spend alone reaches one of its limits; `held` means a limit is reached only
 * by what runs in progress may still spend, so credits can come free.
 */
export type StrategyCreditState = 'free' | 'held' | 'used_up';

export interface CreditRefusal {
  kind: AgentCreditLimitKind;
  isHeldByActiveRuns: boolean;
}

const LIMIT_LABELS: Record<AgentCreditLimitKind, string> = {
  brand: "The brand's daily credit limit",
  daily: "The agent's daily credit limit",
  monthly: "The agent's monthly credit limit",
  run: "The run's own credit budget",
  weekly: "The agent's weekly credit limit",
};

const LIMIT_RESETS: Record<AgentCreditLimitKind, string> = {
  brand: 'Its agents resume the next day.',
  daily: 'It resumes the next day.',
  monthly: 'It resumes next month.',
  run: 'Start a new run instead.',
  weekly: 'It resumes next Monday.',
};

/** Longest wait last: when several limits are reached, it decides the reason. */
const KINDS_BY_WAIT: readonly AgentCreditLimitKind[] = [
  'daily',
  'brand',
  'weekly',
  'monthly',
];

/** A run refused because a credit limit leaves it nothing to spend. */
export class AgentCreditLimitError extends Error {
  readonly limit: AgentCreditLimitKind;
  /**
   * True when the limit is not used up: runs in progress only hold what is
   * left, and may give some of it back when they end.
   */
  readonly isHeldByActiveRuns: boolean;

  constructor(
    readonly strategyId: string,
    refusal: CreditRefusal,
  ) {
    super(
      refusal.isHeldByActiveRuns
        ? `${LIMIT_LABELS[refusal.kind]} is held by runs still in progress.`
        : `${LIMIT_LABELS[refusal.kind]} is used up. ${LIMIT_RESETS[refusal.kind]}`,
    );
    this.name = 'AgentCreditLimitError';
    this.limit = refusal.kind;
    this.isHeldByActiveRuns = refusal.isHeldByActiveRuns;
  }
}

function readNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/**
 * The agent's own limits; null where it has none. A monthly budget nobody set
 * follows a positive daily budget.
 */
export function resolveStrategyCreditLimits(input: {
  dailyCreditBudget: unknown;
  weeklyCreditBudget: unknown;
  monthlyCreditBudget: unknown;
  organizationAgentDailyCap: unknown;
  now?: Date;
}): StrategyCreditLimits {
  const dailyBudget = readNumber(input.dailyCreditBudget) ?? 0;
  const monthlyBudget = readNumber(input.monthlyCreditBudget);
  return {
    ...resolveAgentSpendLimits({
      dailyCreditBudget: dailyBudget,
      organizationAgentDailyCap: readNumber(input.organizationAgentDailyCap),
      weeklyCreditBudget: readNumber(input.weeklyCreditBudget),
    }),
    monthly:
      dailyBudget <= 0
        ? monthlyBudget
        : resolveMonthlyCreditBudget(
            dailyBudget,
            monthlyBudget,
            input.now ?? new Date(),
          ),
  };
}

/** Each limit the agent has, next to what its own window already took. */
export function pairLimitsWithSpend(
  limits: StrategyCreditLimits,
  spend: StrategySpend,
): CreditLimitUsage[] {
  const pairs = [
    { kind: 'daily', limit: limits.daily, period: spend.day },
    { kind: 'weekly', limit: limits.weekly, period: spend.week },
    { kind: 'monthly', limit: limits.monthly, period: spend.month },
  ] as const;
  return pairs.flatMap(({ kind, limit, period }) =>
    limit === null
      ? []
      : [
          {
            kind,
            limit,
            spentCredits: period.spentCredits,
            committedCredits: period.committedCredits,
          },
        ],
  );
}

/** The smallest remainder; null when nothing limits the agent. */
export function resolveRemainingCredits(
  usages: readonly CreditLimitUsage[],
): number | null {
  return usages.length
    ? Math.min(
        ...usages.map(({ limit, committedCredits }) =>
          Math.max(0, limit - committedCredits),
        ),
      )
    : null;
}

/** The limit that refuses a run, a used-up one before one that is only held. */
export function findCreditRefusal(
  usages: readonly CreditLimitUsage[],
): CreditRefusal | null {
  const reached = usages.filter(
    ({ limit, committedCredits }) => committedCredits >= limit,
  );
  const usedUp = reached.filter(
    ({ limit, spentCredits }) => spentCredits >= limit,
  );
  const [refusing] = [...(usedUp.length ? usedUp : reached)].sort(
    (left, right) =>
      KINDS_BY_WAIT.indexOf(right.kind) - KINDS_BY_WAIT.indexOf(left.kind),
  );
  return refusing
    ? { kind: refusing.kind, isHeldByActiveRuns: usedUp.length === 0 }
    : null;
}
