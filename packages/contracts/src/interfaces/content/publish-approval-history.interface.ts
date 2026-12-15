import type { PublishApprovalMethod, PublishApprovalStatus } from '../../enums';

/** One decided publish approval, for the history on the review page. */
export interface IPublishApprovalHistoryItem {
  id: string;
  postId: string;
  postLabel: string;
  brandId: string;
  brandLabel: string;
  platforms: string[];
  /** When the post was set to go out; null for a publish-now approval. */
  scheduledAt: string | null;
  approvedAt: string;
  /** The member whose account approved, or that the agent or key acted for. */
  actorLabel: string | null;
  method: PublishApprovalMethod;
  status: PublishApprovalStatus;
}
