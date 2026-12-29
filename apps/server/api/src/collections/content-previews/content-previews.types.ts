import type { IContentPreviewItemRef } from '@genfeedai/contracts/interfaces';
import type { ContentPreview, WarmupAccount } from '@genfeedai/prisma';

export interface CreateContentPreviewInput {
  warmupAccountId: string;
  organizationId: string;
  brandId: string;
  createdByUserId: string;
  items: IContentPreviewItemRef[];
  expiresAt: Date;
}

/** A link that is still open, with the workspace it was minted for. */
export interface OpenContentPreview {
  preview: ContentPreview;
  account: WarmupAccount;
}

/** Brand values a private link may show, read from the brand record. */
export interface ContentPreviewBrandSource {
  label: string;
  description?: string | null;
  agentConfig?: unknown;
}
