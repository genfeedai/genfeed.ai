import type { SocialMessageWorkflowTriggerStatus } from '@genfeedai/contracts';
import type {
  SocialActionProvenance,
  SocialMessage,
  SocialMessageDirection,
  SocialMessageOrigin,
  SocialMessageType,
  SocialPlatform,
} from '@genfeedai/contracts/interfaces';

export class SocialMessageModel implements SocialMessage {
  id!: string;
  conversation?: string;
  conversationId?: string;
  organization?: string;
  organizationId?: string;
  user?: string | null;
  userId?: string | null;
  brand?: string | null;
  brandId?: string | null;
  credential?: string | null;
  credentialId?: string | null;
  post?: string | null;
  postId?: string | null;
  sourcePostId?: string | null;
  parentMessageId?: string | null;
  platform!: SocialPlatform;
  direction!: SocialMessageDirection;
  messageType!: SocialMessageType;
  origin?: SocialMessageOrigin | null;
  isInboxVisible?: boolean;
  publishedAt?: string | null;
  body!: string;
  externalMessageId?: string | null;
  externalParentMessageId?: string | null;
  senderExternalId?: string | null;
  senderHandle?: string | null;
  senderName?: string | null;
  senderAvatarUrl?: string | null;
  authorRole?: string | null;
  status!: string;
  sourceUrl?: string | null;
  idempotencyKey?: string | null;
  workflowRunId?: string | null;
  workflowTriggerStatus?: SocialMessageWorkflowTriggerStatus | null;
  workflowTriggerJobId?: string | null;
  workflowTriggerError?: string | null;
  workflowTriggerAttemptedAt?: string | null;
  workflowTriggerQueuedAt?: string | null;
  actionProvenance?: SocialActionProvenance;
  failureReason?: string | null;
  metadata?: Record<string, unknown>;
  createdAt!: string;
  updatedAt!: string;

  constructor(partial: Partial<SocialMessage>) {
    Object.assign(this, partial);
  }
}
