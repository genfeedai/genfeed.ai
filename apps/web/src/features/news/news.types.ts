import type { INewsItem, NewsDraftKind } from '@genfeedai/contracts/interfaces';

export interface NewsDraftState {
  /** Identifies the first click; every retry sends it again. */
  requestKey: string;
  status: 'drafting' | 'failed' | 'ready';
  /** The review run the finished draft waits in. */
  turboRunId?: string;
}

export interface NewsItemCardProps {
  draftStateOf: (
    item: INewsItem,
    kind: NewsDraftKind,
  ) => NewsDraftState | undefined;
  item: INewsItem;
  onDraft: (item: INewsItem, kind: NewsDraftKind) => void;
}
