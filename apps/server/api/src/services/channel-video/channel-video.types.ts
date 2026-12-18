import type { BrandRestrictedCaller } from '@api/helpers/utils/auth/api-key-brand-restriction.util';
import type { CredentialPlatform, Status } from '@genfeedai/contracts';
import type { Prisma } from '@genfeedai/prisma';

/** One video and the connected account it is meant for. */
export interface IChannelVideoRequest extends BrandRestrictedCaller {
  assetId: string;
  credentialId: string;
  organizationId: string;
}

export interface IConvertChannelVideoRequest extends IChannelVideoRequest {
  userId: string;
}

export interface IStartChannelVideoConversion {
  brandId: string | null;
  organizationId: string;
  platform: CredentialPlatform;
  sourceId: string;
  userId: string;
}

/** The media a post for one connected account is about to be approved with. */
export interface IPreparePostMediaInput {
  actorUserId: string;
  assetIds: readonly string[];
  brandId: string;
  credentialId: string;
  organizationId: string;
  platform: CredentialPlatform;
  postId: string;
  /** The transaction the approval is written in, when there is one. */
  transaction?: Prisma.TransactionClient;
}

/**
 * Swaps an off-spec video for the copy converted for the post's channel before
 * an approval pins the post's content.
 */
export interface IPublishApprovalMediaPreparer {
  /** @returns whether the post's media changed. */
  preparePostMedia(input: IPreparePostMediaInput): Promise<boolean>;
}

/** The files worker's report on the encode of a copy. */
export interface IChannelVideoCompletion {
  error?: string;
  ingredientId: string;
  organizationId: string;
  status: Status.COMPLETED | Status.FAILED;
}
