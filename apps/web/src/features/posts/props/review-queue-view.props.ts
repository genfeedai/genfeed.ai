import type { IPublishApprovalHistoryItem } from '@genfeedai/contracts/interfaces';
import type { ReviewQueueState } from '@/props/publishing/review-queue.props';

export interface ReviewQueueViewProps {
  history: { error: Error | null; items: IPublishApprovalHistoryItem[] };
  onClosePostDetail: () => void;
  onRefresh: () => void | Promise<void>;
  onSearchChange: (value: string) => void;
  queue: ReviewQueueState;
  /** The page's one search term; blank shows every draft and request. */
  search: string;
  selectedPostId: string | null;
}
