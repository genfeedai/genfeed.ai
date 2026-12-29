import { getActionOriginContext } from '@api/action-origin/action-origin.context';
import { findActorApiKey } from '@api/authorization/brand-access/actor-api-key.util';
import type { ServerPrisma } from '@api/server.dependencies';
import { scopedWhere } from '@api/tenancy/scoped-where';
import {
  ActionOrigin,
  ApiKeyScope,
  PUBLISH_APPROVER_ROLES,
} from '@genfeedai/contracts';
import {
  isPostHeld,
  needsPostApprover,
  type PostAwaitingReviewFields,
  type PostHoldFields,
} from '@genfeedai/helpers/content/post-review.helper';
import { traced } from '@libs/tracing/traced';
import { ForbiddenException } from '@nestjs/common';

type ApproverPrisma = Pick<ServerPrisma, 'member' | 'organization'>;
type Actor = { actorUserId: string; organizationId: string };

/** The actor may not approve posts, by role or by API key. */
export class PostApproverRequiredException extends ForbiddenException {}

/** The scopes an API key needs to approve a post. */
const APPROVAL_KEY_SCOPES: readonly string[] = [
  ApiKeyScope.POSTS_APPROVE,
  ApiKeyScope.ADMIN,
];

/**
 * The one rule for who may approve a post, whatever way they came in: an
 * owner, admin or creator of the organization, the author included, and
 * through an API key only one that may approve.
 */
export const assertMayApprovePosts = traced(
  'assertMayApprovePosts',
  async (prisma: ApproverPrisma, actor: Actor): Promise<void> => {
    const { actorUserId, organizationId } = actor;
    const { apiKeyId } = getActionOriginContext();
    const [approver, ownedOrganization, apiKey] = await Promise.all([
      prisma.member.findFirst({
        select: { id: true },
        where: scopedWhere(organizationId, {
          isActive: true,
          role: { key: { in: [...PUBLISH_APPROVER_ROLES] } },
          userId: actorUserId,
        }),
      }),
      prisma.organization.findFirst({
        select: { id: true },
        where: { id: organizationId, isDeleted: false, userId: actorUserId },
      }),
      apiKeyId
        ? findActorApiKey(prisma, {
            apiKeyId,
            organizationId,
            userId: actorUserId,
          })
        : null,
    ]);
    if (!approver && !ownedOrganization) {
      throw new PostApproverRequiredException(
        'Your role cannot approve posts. Ask an owner, admin or creator to approve this one.',
      );
    }
    if (
      apiKeyId &&
      !apiKey?.scopes.some((scope) => APPROVAL_KEY_SCOPES.includes(scope))
    ) {
      throw new PostApproverRequiredException(
        'This post needs approval, and this API key may not approve posts. Use a key with the approve permission.',
      );
    }
  },
);

/**
 * Publishing or scheduling a post records the actor's approval, which also
 * closes its review and, in the app, lifts a hold. Outside the app the
 * publishing rules judge a held post again themselves. A post nobody was asked
 * to review is left alone.
 */
export const assertMayCloseOpenReview = traced(
  'assertMayCloseOpenReview',
  async (
    prisma: ApproverPrisma,
    params: Actor & {
      posts: readonly (PostAwaitingReviewFields & PostHoldFields)[];
    },
  ): Promise<void> => {
    const isInApp = getActionOriginContext().origin === ActionOrigin.UI;
    if (
      params.posts.some(
        (post) => needsPostApprover(post) || (isInApp && isPostHeld(post)),
      )
    ) {
      await assertMayApprovePosts(prisma, params);
    }
  },
);
