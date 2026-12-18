import type { IPublishApprovalHistoryItem } from '@genfeedai/contracts/interfaces';

export interface PublishApprovalHistorySectionProps {
  error: Error | null;
  items: IPublishApprovalHistoryItem[];
}

export interface PublishApprovalHistoryState
  extends PublishApprovalHistorySectionProps {
  refresh: () => Promise<void>;
}
