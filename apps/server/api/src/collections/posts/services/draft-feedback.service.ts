import { createHash, randomBytes } from 'node:crypto';
import { assertPlatformAvailable } from '@api/action-origin/youtube-app-only.policy';
import type { AuthenticatedUser } from '@api/auth/interfaces/authenticated-user.interface';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import {
  getTenantContext,
  runWithTenantContext,
} from '@libs/prisma/tenant-context';
import { Traced } from '@libs/tracing/traced';
import { ForbiddenException, Inject, Injectable } from '@nestjs/common';

const digest = (token: string) =>
  createHash('sha256').update(token).digest('hex');
type Actor = Pick<
  AuthenticatedUser,
  'organizationId' | 'brandId' | 'userId' | 'allowedBrandIds'
>;
function scope(actor: Actor, postId: string) {
  const { organizationId, brandId, userId, allowedBrandIds } = actor;
  const requestOrganizationId = getTenantContext()?.organizationId;
  if (
    !organizationId ||
    (requestOrganizationId && requestOrganizationId !== organizationId) ||
    !brandId ||
    !userId ||
    !postId ||
    (allowedBrandIds && !allowedBrandIds.includes(brandId))
  )
    throw new ForbiddenException();
  return { organizationId, brandId, postId, isDeleted: false };
}

@Injectable()
@Traced()
export class DraftFeedbackService {
  constructor(
    @Inject(PrismaService)
    private readonly prisma: Pick<PrismaService, 'post' | 'draftFeedbackLink'>,
  ) {}
  async issue(actor: Actor, postId: string, hours: number) {
    const target = scope(actor, postId);
    const post = await this.prisma.post.findFirst({
      where: {
        id: postId,
        organizationId: target.organizationId,
        brandId: target.brandId,
        targetExecutionState: 'draft',
        isDeleted: false,
      },
      select: { updatedAt: true, description: true, platform: true },
    });
    if (!post?.description.trim())
      throw new NotFoundException('Draft feedback link');
    assertPlatformAvailable(post.platform);
    const tenant = Buffer.from(target.organizationId).toString('base64url');
    const token = `${tenant}.${randomBytes(32).toString('hex')}`;
    const expiresAt = new Date(Date.now() + hours * 3600000);
    await this.prisma.draftFeedbackLink.create({
      data: {
        ...target,
        createdById: actor.userId,
        draftUpdatedAt: post.updatedAt,
        tokenHash: digest(token),
        expiresAt,
      },
    });
    return { token, expiresAt };
  }
  async history(actor: Actor, postId: string, before?: string) {
    return this.prisma.draftFeedbackLink.findMany({
      where: {
        ...scope(actor, postId),
        organizationId: actor.organizationId,
        isDeleted: false,
        id: before ? { lt: before } : undefined,
      },
      take: 50,
      orderBy: { id: 'desc' },
      select: {
        id: true,
        createdAt: true,
        expiresAt: true,
        revokedAt: true,
        submittedAt: true,
        feedback: true,
        draftUpdatedAt: true,
      },
    });
  }
  async revoke(actor: Actor, postId: string, id: string) {
    const result = await this.prisma.draftFeedbackLink.updateMany({
      where: {
        ...scope(actor, postId),
        organizationId: actor.organizationId,
        isDeleted: false,
        id,
        revokedAt: null,
      },
      data: { revokedAt: new Date() },
    });
    if (!result.count) throw new NotFoundException('Draft feedback link');
    return { revoked: true };
  }
  async access(token: string, feedback?: string) {
    const tokenHash = digest(token);
    // The full digest binds the routing prefix to the random capability.
    const organizationId = Buffer.from(
      token.split('.')[0],
      'base64url',
    ).toString();
    if (!organizationId) throw new NotFoundException('Draft feedback link');
    return runWithTenantContext({ organizationId }, async () => {
      const link = await this.prisma.draftFeedbackLink.findUnique({
        where: { tokenHash, organizationId, isDeleted: false },
        select: { id: true, brandId: true, postId: true, draftUpdatedAt: true },
      });
      if (!link) throw new NotFoundException('Draft feedback link');
      const { id, brandId, postId, draftUpdatedAt } = link;
      const now = new Date();
      const where = {
        id,
        tokenHash,
        organizationId,
        brandId,
        postId,
        isDeleted: false,
        revokedAt: null,
        submittedAt: null,
        expiresAt: { gt: now },
        post: {
          is: {
            id: postId,
            organizationId,
            brandId,
            targetExecutionState: 'draft',
            isDeleted: false,
            updatedAt: draftUpdatedAt,
            brand: { organizationId, isDeleted: false },
            organization: { isDeleted: false },
          },
        },
      };
      if (feedback !== undefined) {
        const result = await this.prisma.draftFeedbackLink.updateMany({
          where: { ...where, organizationId, isDeleted: false },
          data: { feedback, submittedAt: now },
        });
        if (result.count !== 1)
          throw new NotFoundException('Draft feedback link');
        return { submitted: true };
      }
      const active = await this.prisma.draftFeedbackLink.findFirst({
        where,
        select: {
          expiresAt: true,
          post: { select: { description: true, platform: true } },
        },
      });
      if (!active) throw new NotFoundException('Draft feedback link');
      return { ...active.post, expiresAt: active.expiresAt };
    });
  }
}
