import type { ActivitySource } from '@genfeedai/contracts';

/** A priced piece of work: charged at most once, even when it runs again. */
export interface WorkCharge {
  brandId?: string | null;
  credits: number;
  description: string;
  organizationId: string;
  source: ActivitySource;
  userId: string;
  workloadId: string;
  workloadType: string;
}

/** Work that writes copy, and whose copywriting model writes it. */
export interface TextWorkCharge extends WorkCharge {
  /** The model picked for this run, when there is one. */
  model?: string;
  platform?: string;
}
