import type { PanelTabItem } from '@genfeedai/contracts/interfaces';
import type { CollectionOverflowAction } from '@genfeedai/props/ui/collection/collection.props';
import type { ReactNode } from 'react';

export interface RecordInspectorProps {
  readonly children: ReactNode;
  readonly testId: string;
}

export interface RecordInspectorHeaderProps {
  readonly badges?: ReactNode;
  readonly description?: ReactNode;
  /** Disables the menu while an action on this record is running. */
  readonly isBusy?: boolean;
  /** A separator divides the groups; empty groups are skipped. */
  readonly menuGroups?: readonly (readonly CollectionOverflowAction[])[];
  readonly primaryAction?: ReactNode;
  readonly title: ReactNode;
}

export interface RecordInspectorTabsProps {
  readonly ariaLabel: string;
  /** The first open tab shows first. */
  readonly items: PanelTabItem[];
  /** `${testId}-body` and `${testId}-tabs` name the parts. */
  readonly testId: string;
}
