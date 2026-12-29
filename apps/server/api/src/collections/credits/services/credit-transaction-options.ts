import type { ActivitySource } from '@genfeedai/contracts';
import type {
  IAddCreditsOptions,
  IDeductCreditsOptions,
} from '@genfeedai/contracts/interfaces/billing';

const CREDIT_TRANSACTION_OPTION_KEYS = [
  'actorUserId',
  'brandId',
  'idempotencyKey',
  'metadata',
  'referenceId',
  'referenceType',
] as const satisfies ReadonlyArray<keyof IAddCreditsOptions>;

/**
 * Keeps only the transaction options a caller actually supplied, and returns
 * `undefined` when none were, so the ledger write is untouched for callers that
 * pass no options.
 */
export function creditTransactionOptions(
  options: IAddCreditsOptions | undefined,
): Partial<IAddCreditsOptions> | undefined {
  if (!options) {
    return undefined;
  }

  const supplied: Partial<IAddCreditsOptions> = {};
  for (const key of CREDIT_TRANSACTION_OPTION_KEYS) {
    const value = options[key];
    if (value) {
      Object.assign(supplied, { [key]: value });
    }
  }

  return Object.keys(supplied).length > 0 ? supplied : undefined;
}

/**
 * Serializable isolation is required for the read-modify-write balance
 * cores: at the default ReadCommitted level two concurrent transactions can
 * both read the same balance and double-spend.
 */
export const BALANCE_TX_OPTIONS = {
  isolationLevel: 'Serializable',
} as const;

export type DeductCreditsCoreInput = {
  creditsToDeduct: number;
  description: string;
  options: IDeductCreditsOptions | undefined;
  organizationId: string;
  source: ActivitySource;
  url: string;
  userId: string;
};

export type AddCreditsCoreInput = {
  creditsToAdd: number;
  description: string;
  expiresAt: Date;
  options: IAddCreditsOptions | undefined;
  organizationId: string;
  source: string;
};

export type CreditDeductionResult = {
  newBalance: number;
  wasApplied: boolean;
};

export type CreditAdditionResult = CreditDeductionResult & {
  currentBalance: number;
};

export const AGENT_LLM_ROUND_WORKLOAD_TYPE = 'agent-llm-round';
