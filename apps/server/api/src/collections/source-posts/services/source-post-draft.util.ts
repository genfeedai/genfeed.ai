import { createHash } from 'node:crypto';
import type { SourcePostDocument } from '@api/collections/source-posts/schemas/source-post.schema';
import {
  CredentialPlatform,
  SocialSourcePlatform,
  SourcePostActionType,
} from '@genfeedai/contracts';
import type {
  ListeningPostAttributionInput,
  SourcePostDraftActionInput,
} from '@genfeedai/contracts/interfaces';

export function buildAttributionIdempotencyKey(
  sourcePostId: string,
  actionType: SourcePostDraftActionInput['actionType'],
  attribution: ListeningPostAttributionInput,
): string {
  const digest = createHash('sha256')
    .update(
      [
        sourcePostId,
        actionType ?? SourcePostActionType.DRAFT,
        attribution.listeningTopicId,
        attribution.listeningThemeId,
        ...attribution.listeningEvidenceIds,
      ].join(':'),
    )
    .digest('hex');
  return `listening-response:${digest}`;
}

export function normalizeCredentialPlatform(
  platform: string,
): CredentialPlatform {
  switch (platform) {
    case SocialSourcePlatform.INSTAGRAM:
      return CredentialPlatform.INSTAGRAM;
    case SocialSourcePlatform.TIKTOK:
      return CredentialPlatform.TIKTOK;
    case SocialSourcePlatform.YOUTUBE:
      return CredentialPlatform.YOUTUBE;
    case SocialSourcePlatform.LINKEDIN:
      return CredentialPlatform.LINKEDIN;
    case SocialSourcePlatform.THREADS:
      return CredentialPlatform.THREADS;
    default:
      return CredentialPlatform.TWITTER;
  }
}

export function buildDraftDescription(sourcePost: SourcePostDocument): string {
  const sourceText = sourcePost.text?.trim() || 'this source post';
  if (sourcePost.platform === SocialSourcePlatform.TWITTER) {
    return `Draft a brand-fit response inspired by: ${sourceText}`;
  }
  return `Draft a brand-fit remix inspired by: ${sourceText}`;
}

export function buildDraftLabel(
  actionType: SourcePostDraftActionInput['actionType'],
  sourcePost: SourcePostDocument,
): string {
  const prefix =
    actionType === SourcePostActionType.REPLY
      ? 'Reply'
      : actionType === SourcePostActionType.QUOTE
        ? 'Quote'
        : actionType === SourcePostActionType.REPOST
          ? 'Repost'
          : 'Source draft';
  const handle = sourcePost.authorHandle
    ? `@${sourcePost.authorHandle}`
    : sourcePost.platform;
  return `${prefix}: ${handle}`.slice(0, 120);
}
