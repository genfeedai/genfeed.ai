import type { WorkCharge } from '@api/collections/credits/interfaces/work-charge.interface';

/** What written content is charged on, and whose copywriting model writes it. */
export interface ContentTextCharge extends WorkCharge {
  /** The model picked for this run, when there is one. */
  model?: string;
  platform?: string;
}
