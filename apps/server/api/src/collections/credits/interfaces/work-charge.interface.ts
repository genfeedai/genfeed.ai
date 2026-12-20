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
