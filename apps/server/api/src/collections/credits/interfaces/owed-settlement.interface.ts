import type { ActivitySource } from '@genfeedai/contracts';

/**
 * The charge finished work still owes when its settle failed. It is kept on
 * the open hold, so the expiry sweep charges it instead of giving it back.
 */
export interface OwedSettlement {
  actualCredits: number;
  actorUserId: string;
  brandId?: string;
  description: string;
  settlementIdempotencyKey: string;
  source: ActivitySource;
}

export interface RecordOwedSettlementInput {
  organizationId: string;
  owed: OwedSettlement;
  reservationId: string;
}
