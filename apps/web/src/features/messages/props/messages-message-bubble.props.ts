import type { SocialMessageModel } from '@genfeedai/models/social/social-message.model';

export interface MessagesMessageBubbleProps {
  readonly busyAction: string | null;
  readonly canAttachReference?: boolean;
  readonly canWrite: boolean;
  readonly isReferenced?: boolean;
  readonly message: SocialMessageModel;
  readonly onApproveDraft: (messageId: string) => void;
  readonly onRejectDraft: (messageId: string) => void;
  /** Only offered where an agent conversation can consume the reference. */
  readonly onToggleReference?: (message: SocialMessageModel) => void;
}
