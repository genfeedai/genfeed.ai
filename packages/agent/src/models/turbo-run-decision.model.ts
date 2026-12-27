import type { ITurboRunItem } from '@genfeedai/contracts/interfaces';
import type { ReactNode } from 'react';

export interface TurboRunDraftDecisionProps {
  /** Further actions on the draft, shown next to the decision. */
  children?: ReactNode;
  item: ITurboRunItem;
  platformLabel: string;
  turboRunId: string;
}
