import type { SchedulerPostTarget } from '@api/collections/post-groups/services/post-group.types';
import { FIRST_COMMENT_LABEL } from '@api/collections/posts/services/post-first-comment.util';
import {
  type CredentialPlatform,
  ReleaseAttachmentKind,
} from '@genfeedai/contracts';
import { getChannelThreadChildCapability } from '@genfeedai/contracts/api-types/contracts/channel-capabilities.contract';
import {
  type ReleaseAttachmentInput,
  releaseAttachmentInputSchema,
} from '@genfeedai/contracts/api-types/contracts/scheduler.contract';
import type { Prisma } from '@genfeedai/prisma';
import { BadRequestException } from '@nestjs/common';

/** One comment or thread post a channel target publishes behind its parent. */
export type AttachmentPostPlan = {
  body: string;
  kind: ReleaseAttachmentKind.COMMENT | ReleaseAttachmentKind.THREAD;
  order: number;
};

/**
 * The child posts carry their kind as the label suffix (`<title> comment`).
 * It is the only mark that tells them from the children an agent or the
 * composer wrote, so a release edit manages these rows and no others. The
 * composer's own "First comment" ends the same way and is not one of them.
 */
export const ATTACHMENT_POST_WHERE = {
  OR: [ReleaseAttachmentKind.COMMENT, ReleaseAttachmentKind.THREAD].map(
    (kind) => ({ label: { endsWith: ` ${kind}`, not: FIRST_COMMENT_LABEL } }),
  ),
} satisfies Prisma.PostWhereInput;

/**
 * The most comment and thread posts one target may carry. The sync reads every
 * managed child of a target in one bounded query, so the plan must fit it.
 */
export const MAX_ATTACHMENT_POSTS_PER_TARGET = 50;

export function attachmentPostLabel(
  releaseTitle: string,
  kind: AttachmentPostPlan['kind'],
): string {
  const label = `${releaseTitle} ${kind}`;
  // A release titled "First" must not pass for the composer's own comment.
  return label === FIRST_COMMENT_LABEL ? `Release: ${label}` : label;
}

/** Read the attachments stored as JSON on a release or a target. */
export function readStoredAttachments(
  value: unknown,
): ReleaseAttachmentInput[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value.flatMap((item) => {
    const parsed = releaseAttachmentInputSchema.safeParse(item);
    return parsed.success ? [parsed.data] : [];
  });
}

export type ScopeFollowUpsParams = {
  platform: CredentialPlatform | string;
  releaseAttachments: readonly ReleaseAttachmentInput[];
  targetAttachments: readonly ReleaseAttachmentInput[];
};

/**
 * Pick the comments and thread posts that reach one target, by where they were
 * written.
 *
 * A release-level attachment applies to every target of its platform (or of
 * all platforms when it names none). A target attachment with the same kind and
 * text as a release-level one is the same comment and is kept once.
 */
export function scopeFollowUps(params: ScopeFollowUpsParams): {
  releaseScoped: ReleaseAttachmentInput[];
  /** The target's own follow-ups as written, repeats included. */
  targetFollowUps: ReleaseAttachmentInput[];
  /** The target's own follow-ups that add to the release-wide ones. */
  targetScoped: ReleaseAttachmentInput[];
} {
  const isFollowUp = (attachment: ReleaseAttachmentInput): boolean =>
    attachment.kind === ReleaseAttachmentKind.COMMENT ||
    attachment.kind === ReleaseAttachmentKind.THREAD;

  const releaseScoped = params.releaseAttachments.filter(
    (attachment) =>
      isFollowUp(attachment) &&
      (!attachment.platform || attachment.platform === params.platform),
  );
  // A channel's own comment that repeats a release-wide one adds nothing. The
  // same first comment saved at both levels would otherwise become two child
  // posts, and the publish worker would send both.
  const followUpKey = (attachment: ReleaseAttachmentInput): string =>
    `${attachment.kind}\u0000${attachment.body.trim()}`;
  const releaseKeys = new Set(releaseScoped.map(followUpKey));
  const targetFollowUps = params.targetAttachments.filter(isFollowUp);
  const targetScoped = targetFollowUps.filter(
    (attachment) => !releaseKeys.has(followUpKey(attachment)),
  );
  return { releaseScoped, targetFollowUps, targetScoped };
}

/**
 * Work out the comment and thread posts one target publishes.
 *
 * A channel with no comment surface skips the release-wide ones, which were
 * never aimed at it, and refuses one that was: storing a comment that can never
 * publish would only show a comment that is not queued.
 */
export function planAttachmentPosts(
  params: ScopeFollowUpsParams,
): AttachmentPostPlan[] {
  const { releaseScoped, targetFollowUps, targetScoped } =
    scopeFollowUps(params);

  if (getChannelThreadChildCapability(params.platform).kind === 'unsupported') {
    // Judge the target's own comments as written: a repeat of a release-wide
    // comment is still one the owner aimed at this channel.
    const isAimedAtChannel =
      targetFollowUps.length > 0 ||
      releaseScoped.some((attachment) => attachment.platform);
    if (isAimedAtChannel) {
      throw new BadRequestException(
        `${params.platform} has no comment or thread surface, so a first comment cannot be scheduled for it.`,
      );
    }
    return [];
  }

  const attachments = [...releaseScoped, ...targetScoped];
  if (attachments.length > MAX_ATTACHMENT_POSTS_PER_TARGET) {
    throw new BadRequestException(
      `A channel can carry at most ${MAX_ATTACHMENT_POSTS_PER_TARGET} comments and thread posts.`,
    );
  }

  return attachments.map((attachment, index) => ({
    body: attachment.body,
    kind: attachment.kind as AttachmentPostPlan['kind'],
    order: attachment.order ?? index,
  }));
}

/**
 * A child post copies its parent's lifecycle, schedule and visibility: it is
 * delivered only while it is SCHEDULED, after the parent went live.
 */
export function buildAttachmentPostData(params: {
  attachment: AttachmentPostPlan;
  brandId: string | null;
  groupId: string;
  organizationId: string;
  parent: SchedulerPostTarget;
  releaseTitle: string;
  userId: string;
}): Prisma.PostUncheckedCreateInput {
  const { attachment, parent } = params;
  return {
    brandId: params.brandId,
    credentialId: parent.credentialId,
    description: attachment.body,
    groupId: params.groupId,
    label: attachmentPostLabel(params.releaseTitle, attachment.kind),
    order: attachment.order,
    organizationId: params.organizationId,
    parentId: parent.id,
    platform: parent.platform,
    scheduledDate: parent.scheduledDate,
    targetExecutionState: parent.targetExecutionState,
    timezone: parent.timezone,
    userId: params.userId,
    visibility: parent.visibility,
  } as Prisma.PostUncheckedCreateInput;
}
