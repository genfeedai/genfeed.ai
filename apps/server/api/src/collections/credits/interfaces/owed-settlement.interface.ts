import type { ActivitySource } from '@genfeedai/contracts';
import type {
  IReleaseCreditReservationInput,
  ISettleCreditReservationInput,
} from '@genfeedai/contracts/interfaces/billing';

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

/** The hold calls the expiry sweep needs to charge or give back an owed hold. */
export interface OwedHoldLedger {
  release(input: IReleaseCreditReservationInput): Promise<unknown>;
  settle(input: ISettleCreditReservationInput): Promise<unknown>;
}

/** An expired hold, with the metadata that may keep an owed charge. */
export interface ExpiredHold {
  amount: number;
  id: string;
  metadata: unknown;
  organizationId: string;
}
